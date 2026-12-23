# Fluxos e Concorrência

Esta página detalha os cinco fluxos críticos do plano de controle **`R1-CONTROL-PLANE-CORE`** usando ilustrações **Nano Banana** e diagramas **Mermaid** rastreáveis ao código em `src/`.

![Fluxo end-to-end do comando aether context admit --json](./assets/aether-admit-flow.jpg)

*Ilustração gerada com Nano Banana — catalogada em [docs/assets/ASSETS.md](assets/ASSETS.md).*

---

## 1. Sequência End-to-End (`aether context admit --json`)

```mermaid
sequenceDiagram
  autonumber
  participant Caller as Harness / Usuário
  participant CLI as cli/commands/context-admit.ts
  participant Val as ContractValidator (Ajv2020)
  participant Mutex as SessionMutex (FIFO)
  participant Disc as application/discover.ts
  participant Comp as application/compose.ts
  participant DB as SqliteStoreAdapter (WAL)

  Caller->>CLI: argv explícito (<file|->, --db, --json)
  CLI->>Val: validateContextRequest(raw) [eagerCompile: false]
  alt Schema/args inválido ou > 10 MiB
    Val-->>Caller: stderr JSON (Exit 2, zero DB)
  end
  CLI->>Mutex: runExclusive(session_id)
  Mutex->>DB: readSession() [ensureOpen(false) lazy]
  Mutex->>Disc: discoverArtifacts(scope, required_refs)
  alt Provider obrigatório offline
    Disc-->>Caller: stderr JSON (Exit 5, zero DB)
  end
  Disc->>Comp: artifacts válidos + omissions[]
  Comp->>Comp: orçamento L0-L3 + prefix_digest (L0+L1)
  alt L0 > available_b ou required_ref ausente/expulsa
    Comp-->>Caller: stdout ContextProjection/v1 blocked (Exit 3, zero DB)
  end
  Comp->>DB: commitAdmission (BEGIN IMMEDIATE + CAS)
  alt expected_revision divergente
    DB-->>Caller: ROLLBACK + stdout conflict (Exit 4)
  else Erro de I/O SQLite
    DB-->>Caller: ROLLBACK + stderr JSON redigido (Exit 6)
  else Commit atômico OK
    DB-->>Caller: stdout ContextProjection/v1 ok (Exit 0)
  end
```

---

## 2. Árvore de Decisão de Exit Codes e Garantia *Lazy DB*

```mermaid
flowchart TD
  START["aether context admit <file|->"] --> PARSE{"Arquivo/stdin <= 10 MiB<br/>e JSON válido?"}
  PARSE -- "Não" --> E2["Exit 2 · stderr JSON<br/>(zero .db criado)"]
  PARSE -- "Sim" --> AJV{"Ajv2020 strict e<br/>available_b > 0?"}
  AJV -- "Não" --> E2
  AJV -- "Sim" --> PROV{"Providers obrigatórios<br/>disponíveis?"}
  PROV -- "Não" --> E5["Exit 5 · stderr JSON<br/>(zero .db criado)"]
  PROV -- "Sim" --> BUDGET{"L0 cabe em available_b e<br/>todas required_refs admitidas?"}
  BUDGET -- "Não" --> E3["Exit 3 · stdout blocked<br/>(zero .db criado)"]
  BUDGET -- "Sim" --> CAS{"expected_revision ===<br/>session.revision?"}
  CAS -- "Não" --> E4["Exit 4 · stdout conflict<br/>(zero mutação)"]
  CAS -- "Sim" --> IO{"Commit WAL<br/>bem-sucedido?"}
  IO -- "Não" --> E6["Exit 6 · stderr JSON redigido<br/>(ROLLBACK)"]
  IO -- "Sim" --> E0["Exit 0 · stdout ok<br/>(revision = expected + 1)"]
```

---

## 3. Concorrência: `SessionMutex` FIFO + `BEGIN IMMEDIATE` + CAS

Chamadas simultâneas para o mesmo `session_id` no mesmo processo são serializadas em fila FIFO pelo `SessionMutex`. Entre processos distintos, `BEGIN IMMEDIATE`, `timeout: 5000`, `UNIQUE (session_id, revision)` e a checagem explícita de `expected_revision` impedem *lost updates*.

```mermaid
sequenceDiagram
  autonumber
  participant A as Chamada A (expected_rev=1)
  participant B as Chamada B (expected_rev=1)
  participant M as SessionMutex(sess-01)
  participant DB as SQLite WAL

  par Disparo simultâneo
    A->>M: acquire("sess-01")
  and
    B->>M: acquire("sess-01")
  end
  M-->>A: lock concedido (1º na fila)
  A->>DB: BEGIN IMMEDIATE
  A->>DB: SELECT revision -> 1 (OK)
  A->>DB: INSERT items + projection (rev=2), UPDATE sessions (rev=2)
  A->>DB: COMMIT
  A-->>M: release("sess-01")
  M-->>B: lock concedido (2º na fila)
  B->>DB: BEGIN IMMEDIATE
  B->>DB: SELECT revision -> 2 (!== 1)
  B->>DB: ROLLBACK
  B-->>B: DomainDecisionError -> Exit 4 (status: "conflict")
```

---

## 4. Estabilidade Multi-Turno do Prefixo `L0+L1` e Encolhimento de Orçamento

![Janela de contexto L0-L3 e orçamento de tokens](./assets/aether-layers-budget.jpg)

```mermaid
flowchart LR
  subgraph T1["Turno 1 (rev 0 -> 1)"]
    T1L0["L0 (full)"] --> T1L1["L1 (ordenado UTF-16)"] --> T1D["prefix_digest = D1"]
  end
  subgraph T2["Turno 2 (rev 1 -> 2, mesmo modelo)"]
    T2L0["L0 idêntico"] --> T2L1["L1 idêntico"] --> T2L3["+ novo L3 na cauda"] --> T2D["prefix_digest = D1<br/>cache_prefix_intact: true"]
  end
  subgraph SHRINK["Turno 2 (model_profile menor)"]
    SL0["L0 cabe em available_b"] --> SL1["L1 excedente omitido<br/>(budget_exceeded)"] --> SD["cache_prefix_intact: false"]
  end
  T1D --> T2L0
  T1D -.->|"available_b reduzido"| SL0
```

- Itens existentes em `L0` e `L1` mantêm `item_id` bruto (graças à PK composta `(session_id, item_id)`) e `position` estável (alocada apenas para itens efetivamente admitidos via `max(position) + 1`).
- Caso o `model_profile` encolha entre turnos e um item antigo de `L1` ultrapasse `available_b`, ele é omitido com motivo `budget_exceeded` e `budget.cache_prefix_intact` passa explicitamente para `false`.

---

## 5. Contenção de Dados Não Confiáveis e Isolamento de Escopo

```mermaid
flowchart TD
  ART["Artefato recebido de ContextProvider"] --> VAL["Validação Ajv2020 strict"]
  VAL --> SCOPE{"scope.workspace_id e<br/>scope.project_id casam?"}
  SCOPE -- "Não" --> BLOCK_SCOPE["Rejeitado (isolamento<br/>cross-project)"]
  SCOPE -- "Sim" --> REV{"validity === 'revoked'?"}
  REV -- "Sim" --> OMIT_REV["Omitido em omissions[]<br/>(revoked_contribution)"]
  REV -- "Não" --> TRUST{"Produtor externo<br/>(Metis / Logos / Candidates)?"}
  TRUST -- "Sim" --> FORCE["Força untrusted_data: true<br/>Bloqueia promoção a L0"]
  TRUST -- "Não (Themis L0)" --> KEEP["Preserva untrusted_data: false<br/> elegível para L0"]
  FORCE --> ADMIT["Elegível apenas para L1 / L2 / L3"]
  KEEP --> ADMIT
```
