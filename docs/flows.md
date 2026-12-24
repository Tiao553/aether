# Fluxos e Concorrência

Esta página detalha os **8 fluxos críticos** do Aether **`v0.5.0-r3`** usando ilustrações **Nano Banana** e diagramas **Mermaid** rastreáveis ao código em `src/`.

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

  Caller->>CLI: argv explícito (<file|->, --providers-dir, --db, --json)
  CLI->>CLI: assertNotUncPath + resolveDbPath (GAP-05 / DELIV-M02)
  CLI->>Val: validateContextRequest(raw) [eagerCompile: false]
  alt Schema/args inválido, UNC ou sem provider
    Val-->>Caller: stderr JSON (Exit 2, zero DB)
  end
  CLI->>Mutex: runExclusive(session_id)
  Mutex->>DB: readSession() + getWindowState() [lazy]
  Mutex->>Disc: discoverArtifacts(scope, required_refs)
  alt Provider obrigatório offline
    Disc-->>Caller: stderr JSON (Exit 5, zero DB)
  end
  Disc->>Comp: artifacts válidos (incl. validity: revoked)
  Comp->>Comp: reconciliação 7 estados + effectiveL3Budget(cwnd_l3) + prefix_digest
  alt L0 > B, conflito ou required_ref ausente
    Comp-->>Caller: stdout ContextProjection/v1 blocked (Exit 3, zero mutação)
  end
  Comp->>DB: commitAdmission (BEGIN IMMEDIATE + DELETE/UPDATE/INSERT 2 fases + CAS)
  alt expected_revision divergente
    DB-->>Caller: ROLLBACK + stdout conflict (Exit 4)
  else Erro de I/O / cross-scope
    DB-->>Caller: ROLLBACK + stderr JSON redigido (Exit 6)
  else Commit atômico OK
    DB-->>Caller: stdout ContextProjection/v1 ok (Exit 0)
  end
```

---

## 2. Árvore de Decisão de Exit Codes e Garantia *Lazy DB*

```mermaid
flowchart TD
  START["aether context admit <file|-> --providers-dir <dir>"] --> PARSE{"Não-UNC, <= 10 MiB,<br/>JSON válido e provider explícito?"}
  PARSE -- "Não" --> E2["Exit 2 · stderr JSON<br/>(zero .db criado)"]
  PARSE -- "Sim" --> AJV{"Ajv2020 strict e<br/>available_b > 0?"}
  AJV -- "Não" --> E2
  AJV -- "Sim" --> PROV{"Providers obrigatórios<br/>disponíveis?"}
  PROV -- "Não" --> E5["Exit 5 · stderr JSON<br/>(zero .db criado)"]
  PROV -- "Sim" --> BUDGET{"L0 cabe, sem conflito e<br/>todas required_refs admitidas?"}
  BUDGET -- "Não" --> E3["Exit 3 · stdout blocked<br/>(zero mutação)"]
  BUDGET -- "Sim" --> CAS{"expected_revision ===<br/>session.revision?"}
  CAS -- "Não" --> E4["Exit 4 · stdout conflict<br/>(zero mutação)"]
  CAS -- "Sim" --> IO{"Commit WAL<br/>bem-sucedido?"}
  IO -- "Não" --> E6["Exit 6 · stderr JSON redigido<br/>(ROLLBACK)"]
  IO -- "Sim" --> E0["Exit 0 · stdout ok<br/>(revision = expected + 1)"]
```

---

## 3. Concorrência: `SessionMutex` FIFO + `BEGIN IMMEDIATE` + CAS

Chamadas simultâneas para o mesmo `session_id` (inclusive `restore`, unificado em `BL-R4-02`) são serializadas em fila FIFO pelo `SessionMutex`. Entre processos distintos, `BEGIN IMMEDIATE`, `UNIQUE (session_id, revision)` e `expected_revision` impedem *lost updates*.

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
  A->>DB: DELETE/UPDATE/INSERT 2 fases + projection (rev=2)
  A->>DB: COMMIT
  A-->>M: release("sess-01")
  M-->>B: lock concedido (2º na fila)
  B->>DB: BEGIN IMMEDIATE
  B->>DB: SELECT revision -> 2 (!== 1)
  B->>DB: ROLLBACK
  B-->>B: DomainDecisionError -> Exit 4 (status: "conflict")
```

---

## 4. Estabilidade Multi-Turno do Prefixo `L0+L1` e Renovação Explícita

![Janela de contexto L0-L3 e orçamento de tokens](./assets/aether-layers-budget.jpg)

```mermaid
flowchart LR
  subgraph T1["Turno 1 (rev 0 -> 1)"]
    T1L0["L0 (full, v1)"] --> T1L1["L1 (UTF-16)"] --> T1D["prefix_digest = D1"]
  end
  subgraph T2["Turno 2 (novo L3 na cauda)"]
    T2L0["L0 idêntico"] --> T2L1["L1 idêntico"] --> T2L3["+ L3 (<= effectiveL3Budget)"] --> T2D["prefix_digest = D1<br/>cache_prefix_intact: true"]
  end
  subgraph RENEW["Mudança material L0/L1 (v2)"]
    RL0["L0 reconciliado (v2)"] --> RD["prefix_renewed_material_change<br/>cache_prefix_intact: false"]
  end
  T1D --> T2L0
  T1D -.->|"revisão válida mais recente"| RL0
```

---

## 5. Contenção de Dados Não Confiáveis e Isolamento de Escopo

```mermaid
flowchart TD
  ART["Artefato (ContextProvider / ctx://)"] --> VAL["Validação Ajv2020 strict"]
  VAL --> SCOPE{"scope.workspace_id e<br/>scope.project_id casam?"}
  SCOPE -- "Não" --> BLOCK_SCOPE["Rejeitado (exit 6 não-vazador<br/>em lookups diretos)"]
  SCOPE -- "Sim" --> REC{"Reconciliação 7 estados<br/>(src/domain/reconciliation.ts)"}
  REC -- "revoked" --> DEL["Invalida item persistido +<br/>dependentes transitivos (BFS)"]
  REC -- "obsolete" --> REJ["Rejeita sem sobrescrever<br/>(obsolete_revision)"]
  REC -- "new / newer valid" --> TRUST{"Produtor externo ou ctx://?"}
  TRUST -- "Sim" --> FORCE["untrusted_data: true<br/>Bloqueia promoção a L0"]
  TRUST -- "Não (Themis L0)" --> KEEP["Elegível para L0 (full)"]
```

---

## 6. `TCP/AIMD`, `micro_fold` e 3 Níveis de KV Cache (`R2 / R4.1`)

![Adaptive Context Control Plane & 3-Level KV Cache (R2 / R4.1)](./assets/aether-adaptive-aimd-cache.jpg)

*Ilustração gerada com Nano Banana — catalogada em [docs/assets/ASSETS.md](assets/ASSETS.md).*

```mermaid
flowchart LR
  IN["L0+L1+L2+L3"] --> CAP["effectiveL3Budget = min(cwnd_l3, soft_ceiling - fixed)"]
  CAP -->|"used <= soft_ceiling"| AI["FLOW_NORMAL<br/>Additive Increase"]
  CAP -->|"used > soft_ceiling"| MD["MICRO_PRESSURE<br/>D3_TCP_MICRO_FOLD (L3 tail)"]
  MD --> PRES["Preserva cwnd_l3 / ssthresh_l3<br/>e pares tool_use/tool_result"]
  PRES -->|"L0+L1 >= 85% ou L3 esgotado em safe_boundary"| COMP["COMPACTION (D3 checkpoint+renew)"]
  COMP --> CRIT["CRITICAL (L0 > B -> Exit 3)"]
```

---

## 7. `session checkpoint / restore` e Gate de Revogação (`R4 / R4.1`)

```mermaid
sequenceDiagram
  autonumber
  participant Caller as Harness / Usuário
  participant RS as application/restore.ts
  participant MTX as SessionMutex(cp.session_id)
  participant Auth as domain/authorization.ts
  participant DB as SqliteStoreAdapter

  Caller->>RS: session restore <payload.json>
  RS->>DB: pre-lookup checkpoint (read-only)
  alt Inexistente ou cross-scope
    RS-->>Caller: Exit 6 não-vazador
  end
  RS->>MTX: lock(cp.session_id) [BL-R4-02]
  MTX->>RS: verifica checkpoint_digest SHA-256
  RS->>Auth: revalida TaskAuthorization/v3 (status, expiração, escopo exato, digest)
  alt Revogada / expirada / revisão divergente
    RS-->>Caller: Exit 3 blocked (side_effects_replayed: 0)
  else Válida
    RS-->>Caller: Exit 0 restored (side_effects_replayed: 0)
  end
```

---

## 8. Plano de Dados `CTX` (`WASM` + Frescor Git) e MCP Read-Only (`R3`)

![R3 CTX Data Plane (Zero node-gyp WASM) & Read-Only MCP](./assets/aether-ctx-wasm-mcp.jpg)

*Ilustração gerada com Nano Banana — catalogada em [docs/assets/ASSETS.md](assets/ASSETS.md).*

```mermaid
sequenceDiagram
  autonumber
  participant Client as CLI / MCP Client (stdio)
  participant Guard as path-safety + ctx-uri
  participant Git as git-freshness.ts
  participant AST as web-tree-sitter WASM (lazy)
  participant Rec as reconciliation.ts

  Client->>Guard: ctx://src/app.ts#OrderService (--expected-git-rev)
  Guard->>Guard: rejeita traversal / UNC / symlink / > 2 MiB (Exit 2)
  par Execução concorrente
    Guard->>Git: git status --porcelain=v2 --branch
  and
    Guard->>AST: parse em memória -> extrai slice -> tree.delete() / parser.delete()
  end
  Git->>Rec: compara revisão atual (git:<sha>+dirty)
  alt expected-git-rev divergente
    Rec-->>Client: Exit 3 (stale_git_revision)
  else Fresco
    Rec-->>Client: Exit 0 ChunkDescriptor/v1 (untrusted_data: true, AST fora de L0-L3)
  end
```
