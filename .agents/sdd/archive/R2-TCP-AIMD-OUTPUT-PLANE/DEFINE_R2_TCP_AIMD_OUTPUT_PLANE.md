# DEFINE: Round 2 — TCP/AIMD Window Controller & Output Plane (`R2-TCP-AIMD-OUTPUT-PLANE`)

> Implementar o plano de controle dinâmico de janela (`TCP/AIMD + Lacuna` com máquina de estados e histerese, `AE-02`) e o plano de outputs imutável (`Blob Store` SHA-256 com escrita atômica NTFS/POSIX, índice `SQLite FTS5` e port único `OutputFilter` `Snip` XOR `RTK`, `AE-05`), 100% determinístico (`D3`), com comandos CLI `aether output filter|offload|restore --json` e `aether window inspect|maintain --json`, planejamento de `ADR-004`/`ADR-005` e fechamento do backlog `LOW` do Round 1 (`BL-R1-01`, `BL-R1-03..BL-R1-12`).

## Metadata

| Attribute | Value |
| :--- | :--- |
| **Feature** | `R2-TCP-AIMD-OUTPUT-PLANE` (Round 2 — Onda 1 / MVP F1-A, 100% `D3`) |
| **Date** | `2026-12-23` |
| **Author** | `define-agent` |
| **Status** | `✅ Shipped` *(2026-12-23, `v0.3.0-r2`)* |
| **Clarity Score** | `15/15` |
| **Baseline** | Branch `master`, commit `3a7c695` (`v0.2.0-r1` / `r1-control-plane-core`, `40/40` testes verdes, `96.00/100 PASS`) |
| **Runtime** | Node.js `v24.19.0` (SQLite `3.53.3`, FTS5 nativo; `StatementSync.prototype.close` inexistente), Windows 11 / PowerShell 5.1 + Git Bash 5.3 / Linux |
| **Source** | [BRAINSTORM_AETHER_CLI.md](./BRAINSTORM_AETHER_CLI.md), [ROUND_CONTROL.md](../../../design/ROUND_CONTROL.md), [SHIPPED_2026-12-22.md](../archive/R1-CONTROL-PLANE-CORE/SHIPPED_2026-12-22.md), [ADR-001](../../../design/ADR-001-r05-envelope-and-exit-codes.md), [ADR-002](../../../design/ADR-002-sqlite-driver-windows-node-lts.md), [ADR-003](../../../design/ADR-003-deterministic-token-counter.md) e Arquitetura Aether `v0.4` (`AE-02`, `AE-05`) |

---

## Problem Statement

O Round 1 estabeleceu admissão determinística `L0–L3`, estabilidade de prefixo `L0+L1` e persistência SQLite WAL com CAS, mas ainda não controla pressão dinâmica de janela nem outputs extensos (`25k+` tokens): sem um **Blob Store imutável SHA-256** com escrita atômica e índice `FTS5`, um **port único `OutputFilter`** (`Snip` XOR `RTK`) que preserve evidências críticas (`cwd`, exit code, traceback e paths) e um **controlador `TCP/AIMD + Lacuna`** com histerese atuando exclusivamente na cauda `L3`, sessões reais saturam a janela até compactações tardias que destroem tracebacks, desperdiçam tokens e invalidam o KV Cache (`L0+L1`).

---

## Target Users

| User | Role | Pain Point |
| :--- | :--- | :--- |
| **Engenheiro / Harness consumidor da CLI `aether`** | Operador de sessões assistidas por agentes submetidas a outputs extensos (`pytest`, `tsc`, `git`) | Perde tracebacks, `cwd`, paths ou exit codes em truncamentos ad-hoc; não consegue recuperar o log original byte-a-byte; sofre oscilação/degradação sob pressão progressiva da janela. |
| **Implementadores SDD dos Rounds seguintes (`R4`, `R3`, `R5`)** | Construtores de `Checkpoint`/telemetria (`R4`), `CTX` (`R3`) e adapters de host (`R5`) | Precisam de `artifact_uri` recuperável e indexado em `FTS5`, linhagem `D3_TCP_MICRO_FOLD`, `window_state` dinâmico com transição determinística `COMPACTION` (`checkpoint + renew` D3) e backlog `LOW` do R1 saneado. |
| **Auditor / Governança do Ecossistema Olimpo** | Responsável por determinismo `D3`, integridade SHA-256, isolamento de escopo e Gate V9 | Precisa de prova verificável de escrita atômica NTFS/POSIX, proibição de rewrites concorrentes (`Snip` XOR `RTK`), zero uso oculto de LLM (`D2`), compatibilidade reversa de contratos R0/R1 e zero acoplamento com CLIs irmãs. |

---

## Goals

Requisitos priorizados com MoSCoW para o Round 2:

| Priority | Goal |
| :--- | :--- |
| **MUST** | **`AE-05` — Blob Store Imutável SHA-256 com Escrita Atômica (Windows 11/NTFS + POSIX):** implementar storage local endereçado por conteúdo (`sha256:<64-hex>`) em `src/adapters/blob/` com escrita atômica `temp + fsync + rename`, diretório temporário no **mesmo volume** do destino final (prevenindo `EXDEV`), retry curto e limitado (*bounded*) exclusivamente para erros transitórios NTFS (`EPERM`/`EBUSY`), deduplicação idempotente quando o blob já existe com SHA-256 íntegro, limpeza determinística de arquivos temporários órfãos e verificação de integridade SHA-256 em toda leitura/restore (detectando corrupção com erro operacional explícito). |
| **MUST** | **`AE-05` — Índice Local SQLite FTS5 e Tabela `Artifact`:** estender o adapter SQLite (`src/adapters/sqlite/`, `ADR-002` — `node:sqlite`, SQLite `3.53.3`, FTS5 nativo, sem `stmt.close()`) com a tabela `STRICT` `artifacts` (chave, `workspace_id`/`project_id`/`session_id`, `sha256`, `byte_size`, `mime_type`, `source_command`, `cwd`, `exit_code`, `transform_lineage`, `restore_uri`, `created_at`) e tabela virtual `artifacts_fts` (FTS5 para busca determinística por texto/path/traceback), mantendo isolamento estrito por escopo (`workspace_id`/`project_id`), linhagem explícita **`D3_TCP_MICRO_FOLD`** e compatibilidade total com `omissions[].restore_uri` em `aether.ContextProjection/v1`. |
| **MUST** | **`AE-05` — Port Único `OutputFilter` (`Snip` XOR `RTK`):** definir o port `OutputFilter` em `src/ports/output-filter.ts` e adapters em `src/adapters/output-filter/` garantindo exclusividade mútua rígida (**`Snip` XOR `RTK`** — proibindo rewrites concorrentes ou encadeados sobre o mesmo output; tentativa de habilitar ambos falha com exit `2`); preservar obrigatoriamente `cwd`, comando, `exit_code`, tracebacks/falhas, paths afetados e `artifact_uri` recuperável byte-a-byte (`SHA-256` idêntico ao raw original) em modo 100% `D3`. |
| **MUST** | **`AE-02` — Controlador `TCP/AIMD + Lacuna` (`tcp_window_step`) e Máquina de Estados com Histerese:** implementar em `src/domain/` (`tcp-aimd-window.ts`, `lacuna-policy.ts`, `state-machine.ts`) — 100% puro, sem I/O — o controlador `tcp_window_step` respeitando `available_b = input_limit - output_reserve`, `lacuna_target = floor(available_b * lacuna_ratio)` e `soft_ceiling = available_b - lacuna_target`; crescimento aditivo suave quando abaixo da zona de pressão e redução multiplicativa (micro-folding `D3_TCP_MICRO_FOLD`) restrita **exclusivamente à cauda `L3`**, preservando integralmente `L0` (`mode: "full"`) e estabilidade byte/ordem de `L0+L1` (`cache_prefix_intact: true`); máquina de estados com histerese anti-oscilação (`FLOW_NORMAL` → `MICRO_PRESSURE` → `COMPACTION` → `CRITICAL`), conectando `window_state` dinâmico à projeção (`BL-R1-05`). |
| **MUST** | **`COMPACTION` 100% `D3` Puro (Zero LLM `D2`):** transitar deterministicamente para `COMPACTION` (sinalizando necessidade de `checkpoint + renew` D3, sem invocar LLM) quando `tokens(L0) + tokens(L1) >= ceil(0.85 * available_b)` ou quando a cauda `L3` for totalmente esgotada/dobrada sem recuperar a faixa segura em `safe_boundary`; transitar para `CRITICAL` (com exit `3` e `status: "blocked"` em operações de admissão/manutenção que não conseguem manter `L0` em `available_b`). |
| **MUST** | **Comandos CLI `aether output` e `aether window`:** expor `aether output filter|offload|restore --json` e `aether window inspect|maintain --json` com roteamento *lazy* em `src/cli/index.ts`, flags explícitas (`argv` sem interpolação de shell), `stdout` contendo exatamente `1` documento JSON válido em modo máquina, diagnósticos exclusivamente em `stderr`, exit codes canônicos do `ADR-001` (`0/2/3/4/5/6`) e SLA de cold start `< 500ms`; atualizar `manifest.yaml` (`active_r2`), `describe --json` e `help`. |
| **MUST** | **Planejamento de `ADR-004` e `ADR-005`:** registrar e validar via **Context7 MCP** na Fase 2 (`/design`): `design/ADR-004-output-filter-and-atomic-blob-store.md` (`OutputFilter` `Snip` XOR `RTK` + escrita atômica NTFS/POSIX com retry bounded e temp same-volume) e `design/ADR-005-d3-compaction-vs-d2-seam.md` (`COMPACTION` D3 puro no MVP vs. seam futuro opcional para D2 sem acoplamento LLM). |
| **MUST** | **Suíte de Testes *Property-Based*, Stress `25k+` e Negativos:** `fast-check` (`>= 100` runs por propriedade) cobrindo Lacuna alvo/`soft_ceiling`, redução restrita a `L3` preservando `L0+L1`, e histerese anti-oscilação; stress test com as 3 fixtures de `25k+` tokens em `tests/fixtures/outputs/` (`pytest-fail.log`, `tsc-fail.log`, `git-diff.log`) garantindo zero perda de `cwd`/exit code/traceback/paths e restore byte-a-byte (`SHA-256` idêntico); testes de transição `COMPACTION`/`CRITICAL`, corrupção de blob, isolamento cross-scope no FTS5/restore e conflito `Snip`+`RTK`. |
| **SHOULD** | **Backlog `LOW` do Round 1 (`BL-R1-01`, `BL-R1-03..BL-R1-12`):** incorporar integralmente os 11 itens abertos de `SHIPPED_2026-12-22.md` (nota: `BL-R1-02` já foi fechado no `/ship` do R1) — ver tabela dedicada na Seção *R1 LOW Backlog Mapping* abaixo. |
| **COULD** | **Busca FTS5 determinística via opção em `aether output restore` / `inspect`:** suportar consulta lexical opcional `--query <term>` em busca sobre `artifacts_fts` restrita ao escopo da sessão/projeto, retornando URIs e offsets ordenados por `compareCodeUnits`. |

**Priority Guide:**
- **MUST** = O Round 2 falha sem isso.
- **SHOULD** = Planejado para o Round 2 (backlog `LOW` herdado do R1); qualquer diferimento pontual exige justificativa explícita no `/design` ou `/validate`.
- **COULD** = Conveniência incremental; não pode quebrar compatibilidade reversa nem o SLA `< 500ms`.

---

## Success Criteria

Resultados mensuráveis (todos verificáveis por execução direta na Fase 3.5 `/validate`):

- [ ] **Stress `25k+` tokens & Restore Byte-a-Byte:** todas as 3 fixtures em `tests/fixtures/outputs/` (`pytest-fail.log` `124.6 KB`, `tsc-fail.log` `160.6 KB`, `git-diff.log` `132.0 KB`; cada uma `>= 31k` tokens) passam por `offload` → `filter` (`Snip` e `RTK` separadamente) → `restore` com `100%` de preservação de `cwd`, `exit_code`, comando, tracebacks/erros (`PermissionError`, `TS2322`) e paths, e `restore` produz `SHA-256` **idêntico** ao arquivo original (`0` bytes divergentes).
- [ ] **Exclusividade `Snip` XOR `RTK`:** `0` caminhos de execução permitem `Snip` e `RTK` simultâneos; tentativa explícita de configurar ambos falha com exit `2` (`INVALID_SCHEMA_OR_ARGS`), `stdout` vazio e `stderr` JSON.
- [ ] **Escrita Atômica NTFS/POSIX:** `100%` das escritas do Blob Store usam temp no mesmo volume + `fsync` + `rename`; retry bounded para `EPERM`/`EBUSY` recupera de falha transitória simulada e falha com exit `6` após exceder limite de tentativas, deixando `0` arquivos `.tmp` órfãos após operação bem-sucedida ou falha/limpeza.
- [ ] **Índice FTS5 & Escopo:** `100%` dos artifacts persistidos são indexados em `artifacts` + `artifacts_fts` com `transform_lineage = "D3_TCP_MICRO_FOLD"` (quando dobrados) e `restore_uri` válido em `omissions[]`; `0` vazamentos cross-workspace/cross-project em busca FTS5 ou restore por `artifact_uri`; `0` chamadas a `stmt.close()` (inexistente em Node `v24.19.0`).
- [ ] **Propriedades `fast-check` (`>= 100` runs por propriedade):**
  1. Redução multiplicativa AIMD e micro-fold atuam exclusivamente sobre `L3`: `0` mutações/omissões em `L0` (`mode: "full"`) e `0` alterações no `prefix_digest` de `L0+L1` (`cache_prefix_intact === true`).
  2. Quando `tokens(L0+L1) < ceil(0.85 * available_b)` e `L3` dobrável é suficiente, `tcp_window_step` converge para `used_tokens <= soft_ceiling` (preservando `lacuna_free_tokens >= lacuna_target`).
  3. Histerese anti-oscilação impede alternância `FLOW_NORMAL ↔ MICRO_PRESSURE` em oscilações pequenas dentro da banda morta configurada.
- [ ] **Transições `COMPACTION` / `CRITICAL` 100% `D3`:** quando `tokens(L0) + tokens(L1) >= ceil(0.85 * available_b)` ou `L3` é esgotado em `safe_boundary` sem recuperar o teto seguro, `window_state` transita para `COMPACTION` (com sinalização determinística `checkpoint_renew_required: true`, `mode: "D3"`, `0` chamadas LLM); se `tokens(L0) > available_b`, transita para `CRITICAL` (`status: "blocked"`, exit `3`).
- [ ] **CLI, Contratos & Cold Start:** `aether output filter|offload|restore --json` e `aether window inspect|maintain --json` emitem `1` JSON válido em `stdout` e `stderr` vazio em sucesso/`blocked`/`conflict` (exit `0/3/4`); erros de processo usam exit `2/5/6` com `stderr` JSON redigido; cold start de todos os comandos ativos permanece `< 500ms` no Windows 11 / Node `v24.19.0`.
- [ ] **Compatibilidade Reversa & Não-Regressão:** `100%` dos schemas R0 (`contracts/`), fixtures R0/R1 e `40/40` testes existentes continuam verdes (`0` quebras de `additionalProperties: false`); se um novo schema/contrato local for necessário para payloads de output/window, deve ser aditivo e sem mutar os contratos congelados R0/R1.
- [ ] **Backlog `LOW` do R1:** `11/11` itens (`BL-R1-01`, `BL-R1-03..BL-R1-12`) endereçados e verificados conforme tabela de mapeamento (com `BL-R1-02` já fechado no R1).
- [ ] **ADRs, Gate V9 & Qualidade:** `ADR-004` e `ADR-005` publicados em `design/` (validados via **Context7 MCP** no `/design`); `0` imports de CLIs irmãs do Olimpo; `0` escopo de `R3`/`R5`/`D2`/`graph.db`/daemon; arquivos `.md` com LF e newline final; gate `/validate` com score **`>= 90` por dimensão** e veredito **`PASS`**.

---

## R1 LOW Backlog Mapping (`BL-R1-01`, `BL-R1-03..BL-R1-12`)

Todos os 11 itens remanescentes de [SHIPPED_2026-12-22.md](../archive/R1-CONTROL-PLANE-CORE/SHIPPED_2026-12-22.md) estão mapeados no escopo do Round 2 (`BL-R1-02` já encerrado no `/ship` do R1):

| ID | Origem / Descrição | Escopo no R2 | Verificação no R2 |
| :--- | :--- | :--- | :--- |
| **`BL-R1-01`** | Substituir `localeCompare()` residual em `src/contracts/registry.ts` (`loadSchemaRegistry`) por `compareCodeUnits` | Entra (`SHOULD` — higiene determinística D3) | Teste unitário de ordenação UTF-16 independente de locale + scan estático `localeCompare` = `0` em `src/` |
| **`BL-R1-03`** | Refinar rótulo interno `'l0_budget_overflow'` quando disparado por `required_ref` não-`L0` em `src/application/compose.ts` | Entra (`SHOULD` — clareza diagnóstica sem quebrar exit `3`) | Teste unitário validando reason distinto (`required_ref_budget_overflow`) preservando exit `3` e schema `ContextProjection/v1` |
| **`BL-R1-04`** | Espelhar `untrusted_data: true` dentro de `content` em `FixtureCandidatesProvider` (opcional) | Entra (`SHOULD` — defesa em profundidade) | Teste de integração verificando flag tanto no registro quanto em `content` (sem quebrar `prefix_digest` R1 existente quando ausente) |
| **`BL-R1-05`** | Conectar `window_state` dinâmico (`MICRO_PRESSURE` / `COMPACTION`) em `src/application/compose.ts` | **Obrigatório (`MUST` — core `AE-02`)** | Testes unitários, `fast-check` e integração validando `FLOW_NORMAL`/`MICRO_PRESSURE`/`COMPACTION`/`CRITICAL` |
| **`BL-R1-06`** | Avaliar `UNIQUE (session_id, layer, position)` / `UNIQUE (session_id, ref)` no DDL de `context_items` (`src/adapters/sqlite/schema.ts`) | Entra (`SHOULD` — decisão documentada no `/design` + migração idempotente se adotado) | Teste SQLite garantindo compatibilidade com bancos R1 existentes e ausência de duplicatas de `(session_id, ref)` ou `(session_id, layer, position)` |
| **`BL-R1-07`** | Extrair helper compartilhado para boilerplate de `FixtureThemisProvider` / `Metis` / `Logos` | Entra (`SHOULD` — refatoração segura sem alterar comportamento) | Suíte R1 existente verde + redução de duplicação verificada no `CodeCrew` |
| **`BL-R1-08`** | Adicionar asserção explícita de redaction no teste `SQLITE_IOERR` em `tests/integration/context-admit.test.ts` | Entra (`SHOULD` — cobertura de segurança) | Teste verificando ausência de segredo sintético no `stderr` em falha `SQLITE_IOERR` (exit `6`) |
| **`BL-R1-09`** | Adicionar teto agregado de tamanho/contagem de arquivos em `loadJsonFiles()` (`src/adapters/fixture-providers/fixture-providers.ts`) | Entra (`SHOULD` — proteção DoS local) | Teste negativo disparando exit `2` ao exceder contagem ou bytes agregados |
| **`BL-R1-10`** | Revisar proteção contra symlink/TOCTOU ao ler fixtures/candidatos externos (`fixture-providers.ts`) | Entra (`SHOULD` — hardening NTFS/POSIX) | Teste com symlink/junction recusado ou tratado com segurança (`lstatSync` / verificação canônica) |
| **`BL-R1-11`** | Usar `spawnSync` em `runContextAdmitSmoke()` (`scripts/run-gate.mjs`) para validar explicitamente `stderr === ''` | Entra (`SHOULD` — rigor do gate) | Execução do `scripts/run-gate.mjs verify` confirmando `status === 0` e `stderr === ''` |
| **`BL-R1-12`** | Documentar `eagerCompile: false` na tabela de configuração ao evoluir o runtime no R2+ | Entra (`SHOULD` — documentação operacional) | Verificação na doc (`DESIGN_R2` / `RUNBOOK_R2` / `README.md`) |

*(Nota: `BL-R1-02` — sincronização de `PRIMARY KEY (session_id, item_id)` em `DEFINE_R1_CONTROL_PLANE_CORE.md` — já foi concluído no `/ship` do R1 em `2026-12-22`.)*

---

## Acceptance Tests

| ID | Scenario | Given | When | Then |
| :--- | :--- | :--- | :--- | :--- |
| **AT-201** | Stress `25k+` tokens (`pytest-fail.log`, `tsc-fail.log`, `git-diff.log`) — `offload` → `filter` → `restore` | As 3 fixtures de `tests/fixtures/outputs/` (`>= 31k` tokens cada), Blob Store limpo e SQLite WAL inicializado no escopo `ws-01`/`proj-a` | Executar `aether output offload --json`, depois `aether output filter --json` (com `snip` e, em execução separada, `rtk`) e por fim `aether output restore --json` | Exit `0` em todos; `filter` reduz significativamente os tokens mantendo `cwd`, comando, `exit_code`, tracebacks/erros (`PermissionError`, `TS2322`) e paths afetados; `transform_lineage: "D3_TCP_MICRO_FOLD"`; `restore` devolve payload byte-a-byte idêntico ao original (`SHA-256` igual) com `stderr` vazio. |
| **AT-202** | Exclusividade mútua `OutputFilter` (`Snip` XOR `RTK`) | Requisição de `aether output filter --json` especificando ambos `snip` e `rtk` (ou flags conflitantes) | Executar comando CLI | Exit `2` (`INVALID_SCHEMA_OR_ARGS`); `stdout` vazio; `stderr` JSON estruturado proibindo rewrites concorrentes; `0` blobs escritos. |
| **AT-203** | Blob Store atômico NTFS/POSIX, deduplicação e retry bounded (`EPERM`/`EBUSY`) | (a) Mesmo payload submetido duas vezes; (b) falha transitória `EPERM`/`EBUSY` injetada na 1ª tentativa de `rename`; (c) falha persistente excedendo limite de retries; (d) temp órfão pré-existente | Executar escrita/offload e limpeza | Em (a), armazenamento idempotente (1 arquivo físico, mesmo `sha256`). Em (b), retry bounded recupera com sucesso e `0` `.tmp` residuais. Em (c), falha explícita com exit `6` e limpeza do `.tmp`. Em (d), órfão elegível é removido deterministicamente. |
| **AT-204** | Integridade SHA-256 corrompida no restore | Blob armazenado no Blob Store com 1 byte adulterado em disco após `offload` | Executar `aether output restore --json` pelo `artifact_uri` | Falha explícita com exit `6` (`OPERATIONAL_FAILURE`), `stdout` vazio e `stderr` JSON diagnosticando mismatch SHA-256 (nunca retorna payload corrompido). |
| **AT-205** | Índice SQLite FTS5 e isolamento de escopo (`workspace_id`/`project_id`) | Artifacts de `pytest-fail.log` em `ws-01/proj-a` e outro em `ws-01/proj-b` (ou `ws-02/proj-a`) | Consultar `artifacts_fts` / executar `aether output restore --json` a partir de `ws-01/proj-a` para URI ou termo pertencente a `proj-b` | Busca FTS5 em `proj-a` retorna apenas registros de `proj-a`; tentativa de restore cross-scope falha explicitamente sem vazar conteúdo ou metadados do outro escopo. |
| **AT-206** | *Property-based* (`fast-check` `>= 100` runs): Lacuna alvo e `soft_ceiling` | Gerador arbitrário de `model_profile`, `L0`, `L1` (com `L0+L1 < ceil(0.85 * available_b)`) e itens `L3` dobráveis | Executar `>= 100` runs de `tcp_window_step` | Sempre que houver `L3` dobrável suficiente, a decisão resultante respeita `used_tokens <= soft_ceiling` (`lacuna_free_tokens >= lacuna_target`). |
| **AT-207** | *Property-based* (`fast-check` `>= 100` runs): redução restrita a `L3` preservando `L0+L1` | Gerador arbitrário de janelas sob pressão com prefixo `L0+L1` válido e múltiplos itens `L3` | Executar `>= 100` runs de `micro_fold` / `tcp_window_step` | `100%` dos itens `L0` permanecem em `mode: "full"`; `prefix_digest` e ordem byte-a-byte de `L0+L1` permanecem inalterados (`cache_prefix_intact === true`); somente `L3` é dobrado para `micro_folded_handle` ou omitido com `omissions[].restore_uri`. |
| **AT-208** | *Property-based* (`fast-check` `>= 100` runs): histerese anti-oscilação | Sequências arbitrárias de ocupação de janela variando dentro da banda morta entre o limiar de entrada e o de saída de `MICRO_PRESSURE` | Executar `>= 100` runs da máquina de estados | O estado não oscila (`FLOW_NORMAL ↔ MICRO_PRESSURE`) dentro da banda de histerese; a saída de `MICRO_PRESSURE` para `FLOW_NORMAL` exige cruzamento explícito do limiar de recuperação configurado (ou contagem de turnos estáveis determinística). |
| **AT-209** | Transição `COMPACTION` (`D3` puro) em `L0+L1 >= 85%` | Sessão válida com `tokens(L0) + tokens(L1) >= ceil(0.85 * available_b)` e `tokens(L0) <= available_b` | Executar `aether window maintain --json` (e/ou `aether context admit --json`) | `window_state` transita para `COMPACTION`; resposta sinaliza deterministicamente `checkpoint_renew_required: true`, `compaction_mode: "D3"` e zero invocação LLM (`D2`); `L0` e `L1` permanecem intactos. |
| **AT-210** | Transição `COMPACTION` em `L3` esgotado em `safe_boundary` e `CRITICAL` em `L0 > available_b` | (a) `L0+L1 < 85%`, mas `L3` já totalmente dobrado e ocupação ainda acima do teto em `safe_boundary`; (b) `tokens(L0) > available_b` | Executar `aether window maintain --json` / `aether context admit --json` | Em (a), `window_state: "COMPACTION"` com sinalização `checkpoint_renew_required: true` (`D3`). Em (b), `window_state: "CRITICAL"`, `status: "blocked"`, exit `3`, `stderr` vazio e zero mutação parcial no SQLite. |
| **AT-211** | Trace de pressão `tests/fixtures/sessions/session-pressure-01.json` ponta a ponta | Turnos `1→5` da fixture (`L0` 1200 → `L1` 6400 → `L3` 28000 → `L3` 105000 → `pre.model` 0) com `available_b = 191808`, `lacuna_ratio = 0.3` (`soft_ceiling = 134266`) | Reproduzir sequência via `window inspect` / `window maintain` / `micro_fold` | Turnos 1–3 em `FLOW_NORMAL`; turno 4 aciona `MICRO_PRESSURE` e reduz `L3` (registrando `omissions[].restore_uri` apontando ao blob SHA-256 + `D3_TCP_MICRO_FOLD`); turno 5 retorna a `FLOW_NORMAL` com `cache_prefix_intact: true`. |
| **AT-212** | CLI `aether output` & `aether window` — contratos, exit codes, CAS e cold start | Invocações válidas, schema/flags inválidas, sessão inexistente/conflito CAS e medição de cold start no Windows 11 / Node `v24.19.0` | Executar os 5 subcomandos com `--json` | `0` em sucesso; `2` em args/schema inválido (`stderr` JSON, `stdout` vazio); `3` em `CRITICAL`/bloqueio `L0`; `4` em conflito `expected_revision` em `window maintain`; `6` em falha operacional; `stdout` puro JSON em todos; cold start `< 500ms` cada (lazy imports preservados). |
| **AT-213** | Compatibilidade reversa R0/R1, pitfall Node `v24.19.0` e Gate V9 | Árvore `src/`, schemas congelados R0/R1 e suíte completa `tests/` | Executar `npm run verify` / `verify:r2` e scan estático | `0` erros TS (`tsconfig.json` + `tsconfig.test.json`); `40/40` testes R0/R1 preservados; `0` chamadas a `stmt.close()`; `0` imports de `node:sqlite` fora de `src/adapters/sqlite/`; `0` imports de CLIs irmãs do Olimpo; `0` `ExperimentalWarning`; `stderr === ''` validado via `spawnSync`. |
| **AT-214** | Fechamento do backlog `LOW` do R1 (`BL-R1-01`, `BL-R1-03..BL-R1-12`) | Implementação R2 completa | Executar testes direcionados e checagens estáticas da tabela *R1 LOW Backlog Mapping* | `11/11` itens comprovados (`localeCompare` = `0`, reason distinto para `required_ref` não-`L0`, `untrusted_data` espelhado, `window_state` dinâmico, DDL `UNIQUE` avaliado/testado, helper compartilhado de providers, asserção redaction em `SQLITE_IOERR`, teto agregado em `loadJsonFiles`, guard symlink/TOCTOU, `spawnSync` em `run-gate.mjs`, `eagerCompile: false` documentado). |

---

## Out of Scope

Explicitamente **NÃO** incluído no Round 2:

- **`AE-07` / `AE-08` — Round 4 (`R4-CONTINUITY-TELEMETRY`):** implementação completa de `aether session checkpoint|restore --json` (com revalidação runtime de `TaskAuthorization/v3`), telemetria append-only NDJSON/OTel `MetricEvent` com deduplicação por `event_id` e `aether benchmark run --json`. *(No R2, `COMPACTION` apenas **sinaliza** deterministicamente `checkpoint_renew_required: true` em modo `D3`.)*
- **Resumo semântico LLM (`D2`) em `COMPACTION`:** proibido no MVP F1-A (`ADR-005` define apenas o *seam* arquitetural para extensão futura opcional).
- **`R3-CTX-DATA-PLANE` (`AE-03`):** `ripgrep`, `Tree-sitter`/LSP, handles `ctx://path#symbol`, comando `aether ctx read` e endpoint MCP read-only.
- **`R5-HARNESS-ADAPTERS`:** integração real com `GitHub Copilot`, `Antigravity`, `Codex` e `Claude` (`OpenCode` diferido), `LifecycleBridge` e instalação de hooks em hosts reais.
- **`graph.db` compartilhado**, **daemon/broker central residente**, **plugin de distribuição do Olimpo** e **Agent Factory**.

---

## Constraints

| Type | Constraint | Impact |
| :--- | :--- | :--- |
| **Runtime / Pitfall** | Node.js `v24.19.0` + SQLite `3.53.3` (FTS5 nativo, zero `ExperimentalWarning`); **`StatementSync.prototype.close` NÃO existe** | Proíbe chamar `stmt.close()` em qualquer adapter ou teste; fechar exclusivamente `db.close()`. FTS5 já vem habilitado nativamente no `node:sqlite`. |
| **Platform / Shell** | Windows 11 / NTFS + PowerShell 5.1 (sem `&&`/`||` em comandos) e compatibilidade POSIX/Linux + Git Bash 5.3 | Escrita atômica deve usar temp no mesmo volume, retry bounded para `EPERM`/`EBUSY` (AV/indexer NTFS) e separadores portáveis (`node:path`). Scripts `.md`/`.ts`/`.json` com line endings **LF** e newline final (pre-commit). |
| **Git Safety** | Jamais executar `git push` neste fluxo local | Todos os checkpoints/commits permanecem locais na branch autorizada. |
| **Contract Compatibility** | Schemas R0 (`contracts/`) têm `additionalProperties: false` (`ADR-001`) e `40/40` testes R0/R1 ativos | **Proibido** quebrar `aether.ContextRequest/v1`, `aether.ContextProjection/v1` ou fixtures R0/R1 existentes. Novos campos de I/O de `output`/`window` devem usar contratos dedicados versionados (a definir no `/design` mantendo `r05.Envelope/v1`) sem alterar contratos congelados. |
| **Determinism (`D3`)** | Zero resumo LLM (`D2`), zero rede, zero `localeCompare()`, zero heurística não-determinística | `OutputFilter`, `tcp_window_step`, `state-machine`, busca FTS5 e `COMPACTION` devem produzir resultados idênticos em execuções repetidas para a mesma entrada. |
| **Architecture & Encapsulation** | Clean/Hexagonal: `src/domain/` puro (zero I/O), `node:sqlite` isolado em `src/adapters/sqlite/`, `node:fs` do Blob Store isolado em `src/adapters/blob/`, `OutputFilter` único (`Snip` XOR `RTK`) | Garante testabilidade por propriedades (`fast-check`) e substituição futura de adapters sem reescrever domínio. |
| **Performance** | Cold start `< 500ms` por comando CLI no Windows 11 (~`253ms` só de startup do `node.exe`) | Preservar dynamic lazy imports por comando em `src/cli/index.ts`; não carregar `node:sqlite`, `Ajv2020` nem o módulo de blob/FTS5 em comandos que não os utilizam. |
| **Governance** | Gate V9 do Olimpo (zero acoplamento com `atlas`, `themis`, `metis`, `logos` ou `olympo-distribution`; zero daemon; zero `graph.db`) | Autonomia total do repositório `aether`. |
| **Quality** | Sem KB nativa TypeScript/SQLite/FTS5/NTFS no AgentSpec | Consulta obrigatória ao **Context7 MCP** na Fase 2 (`/design`) para `node:sqlite` FTS5, `fs.fsync`/`rename` atômico no Node 24 e `fast-check`/`Vitest`. Gate `/validate >= 90` por dimensão (`PASS`). |

---

## Technical Context

| Aspect | Value | Notes |
| :--- | :--- | :--- |
| **Deployment Location** | `src/domain/` (`tcp-aimd-window.ts`, `lacuna-policy.ts`, `state-machine.ts`), `src/application/` (`micro-fold.ts`, `output-offload.ts`, `output-restore.ts`, `window-control.ts`, evolução de `compose.ts`), `src/ports/` (`output-filter.ts`, `blob-store.ts`, extensão de `sqlite-store.ts`), `src/adapters/` (`blob/`, `output-filter/`, extensão `sqlite/` com `artifacts` + `artifacts_fts`, limpeza `fixture-providers/`), `src/cli/commands/` (`output.ts`, `window.ts`), `src/contracts/` (higiene `BL-R1-01`), `design/ADR-004-*.md`, `design/ADR-005-*.md`, `tests/{unit,property,integration}/`, `scripts/run-gate.mjs`, `manifest.yaml` | Segue integralmente a árvore hexagonal do `ROUND_CONTROL.md` (Seção 3 — Round 2). |
| **KB Domains** | `testing`, `data-quality`, `security`, `data-modeling` (apoio conceitual transversal) + **Context7 MCP obrigatório no `/design`** | Sem KB nativa TS/Node 24/FTS5/NTFS; APIs reais validadas no `/design`. |
| **IaC Impact** | `None` | CLI local-first; Blob Store em filesystem local + SQLite WAL/FTS5 local. |

---

## Data Contract (Novas Entidades, Linhagem e Fronteiras CLI — Round 2)

### 1. Tabela `artifacts` e Índice Virtual `artifacts_fts` (`node:sqlite` `STRICT` + FTS5)

| Entidade / Tabela | Campos Principais | Chaves, Índices e Invariantes | PII / Segredo? |
| :--- | :--- | :--- | :--- |
| **`artifacts`** | `artifact_id TEXT`, `sha256 TEXT`, `workspace_id TEXT`, `project_id TEXT`, `session_id TEXT`, `byte_size INTEGER`, `raw_tokens INTEGER`, `filtered_tokens INTEGER`, `filter_engine TEXT`, `transform_lineage TEXT`, `cwd TEXT`, `command TEXT`, `exit_code INTEGER`, `restore_uri TEXT`, `blob_rel_path TEXT`, `created_at TEXT` | `PRIMARY KEY (artifact_id)`; `CHECK (filter_engine IN ('none', 'snip', 'rtk'))`; `CHECK (transform_lineage IN ('RAW_OFFLOAD', 'D3_TCP_MICRO_FOLD'))`; `CHECK (byte_size >= 0)`; `CHECK (raw_tokens >= 0)`; `CHECK (filtered_tokens >= 0)`; índice em `(workspace_id, project_id, session_id)` e `UNIQUE (workspace_id, project_id, sha256)` ou deduplicação lógica por escopo (a detalhar no `/design` garantindo zero vazamento cross-scope) | Possible no conteúdo bruto do blob; nunca vazar payload ou segredo em `stderr` |
| **`artifacts_fts`** (`VIRTUAL TABLE ... USING fts5`) | `artifact_id UNINDEXED`, `workspace_id UNINDEXED`, `project_id UNINDEXED`, `session_id UNINDEXED`, `source_command`, `cwd`, `paths_text`, `diagnostics_text`, `summary_text` | Busca lexical determinística sempre filtrada por `workspace_id` e `project_id`; atualização transacional sincronizada com `artifacts` | Mesma disciplina de redaction e isolamento de escopo |

### 2. Reaproveitamento de `aether.ContextProjection/v1` (Compatibilidade Reversa R0/R1)

- `window_state`: passa a emitir dinamicamente `FLOW_NORMAL`, `MICRO_PRESSURE`, `COMPACTION` ou `CRITICAL` (todos já presentes no `enum` congelado do schema R0).
- `admitted_items[].mode`: itens `L3` dobrados usam `micro_folded_handle` (já presente no `enum` congelado do schema R0); `L0` permanece **sempre** `full`.
- `omissions[].restore_uri`: itens offloaded/dobrados registram `artifact://sha256/<64-hex>` (ou esquema canônico único a fixar no `ADR-004`) rastreável diretamente até o Blob Store e `artifacts`.
- `budget.cache_prefix_intact`: permanece `true` em toda operação válida de `MICRO_PRESSURE` / `micro_fold` / `COMPACTION` D3 que não altere `L0+L1`.

### 3. Fronteira dos Novos Comandos CLI (Todos `--json`)

| Comando | Entrada Principal | Saída (`stdout` JSON) | Exit Codes Relevantes |
| :--- | :--- | :--- | :--- |
| `aether output offload --json` | Payload/arquivo raw + metadados (`scope`, `session_id`, `cwd`, `command`, `exit_code`) | `artifact_uri`, `sha256`, `byte_size`, `raw_tokens`, `transform_lineage: "RAW_OFFLOAD"`, `deduplicated` | `0`, `2`, `6` |
| `aether output filter --json` | Payload/arquivo raw ou `artifact_uri` + engine (`snip` **XOR** `rtk`) + metadados | Output filtrado preservando `cwd`/`exit_code`/traceback/paths + `artifact_uri`, `sha256`, `raw_tokens`, `filtered_tokens`, `filter_engine`, `transform_lineage: "D3_TCP_MICRO_FOLD"` | `0`, `2`, `6` |
| `aether output restore --json` | `artifact_uri` (ou `--query <term>` opcional) + `scope` | Conteúdo bruto restaurado (com `sha256` verificado byte-a-byte) ou lista determinística de matches FTS5 no escopo | `0`, `2`, `6` |
| `aether window inspect --json` | `session_id` + `scope` + `model_profile` | Estado atual (`window_state`), métricas (`available_b`, `lacuna_target`, `soft_ceiling`, `used_tokens`, `lacuna_free_tokens`, `l0_l1_ratio`), `checkpoint_renew_required` | `0`, `2`, `6` |
| `aether window maintain --json` | `session_id` + `scope` + `model_profile` + `expected_revision` (CAS) | Decisão `tcp_window_step`, novo `window_state`, itens `L3` dobrados/omitidos (`restore_uri`), `prefix_digest`, `cache_prefix_intact`, `checkpoint_renew_required`, `compaction_mode: "D3"` | `0`, `2`, `3`, `4`, `6` |

### 4. Fixtures Canônicas Existentes (Ancoragem Direta)

| Fixture | Tamanho | Linhas | Metadados Chave no Log |
| :--- | ---: | ---: | :--- |
| `tests/fixtures/outputs/pytest-fail.log` | `124,622` B | `497` | `cwd: C:/workspace/sample-project`, `command: pytest -vv tests/`, `exit_code: 1`, `PermissionError` (`src/auth/guard.py:88`) |
| `tests/fixtures/outputs/tsc-fail.log` | `160,577` B | `758` | `cwd: C:/workspace/sample-project`, `command: npx tsc --noEmit --pretty false`, `exit_code: 2`, erros `TS2322` |
| `tests/fixtures/outputs/git-diff.log` | `131,953` B | `2,866` | `cwd: C:/workspace/sample-project`, `command: git diff --unified=3 origin/main...HEAD`, `exit_code: 0` |
| `tests/fixtures/sessions/session-pressure-01.json` | — | `22` | Trace 5 turnos (`claude-sonnet-4`, `input_limit: 200000`, `output_reserve: 8192`, `lacuna_ratio: 0.3`) |

---

## Assumptions

| ID | Assumption | If Wrong, Impact | Validated? |
| :--- | :--- | :--- | :--- |
| **A-201** | SQLite `3.53.3` embutido no Node `v24.19.0` tem FTS5 compilado e ativo sem flags experimentais nem `ExperimentalWarning` | Exigiria fallback ou índice alternativo (`ADR-002`) | `[x]` (validado no `ADR-002` e `doctor --json`) |
| **A-202** | `StatementSync.prototype.close` não existe em Node `v24.19.0`; encerrar apenas `db.close()` é seguro e não vaza statements preparados | Vazamento de handle ou `TypeError` em runtime | `[x]` (probe empírico registrado no R1 `SHIPPED_2026-12-22.md`) |
| **A-203** | Temp file no mesmo diretório/volume do blob final + `fsync` + `rename` com retry curto bounded para `EPERM`/`EBUSY` elimina falhas transitórias de NTFS/AV mantendo atomicidade | Risco de `EXDEV` ou corrupção parcial em crash | `[ ]` (validar detalhes de API `node:fs` via Context7 MCP no `/design` / `ADR-004` + `AT-203`) |
| **A-204** | Os engines `Snip` e `RTK` podem ser implementados como estratégias determinísticas `D3` puras em TypeScript atrás de `OutputFilter` (sem depender de binários externos obrigatórios para o MVP F1-A) | Se exigissem binários externos não instalados no Windows, quebrariam hermeticidade e SLA `< 500ms` | `[ ]` (fechar contrato exato no `ADR-004` na Fase 2 `/design`) |
| **A-205** | Os 40 testes existentes e todos os schemas em `contracts/` (`additionalProperties: false`) permanecem compatíveis sem bump de versão `v1 → v2` | Exigiria evolução versionada explícita de contrato antes do `/build` | `[x]` (verificados `aether.context-request.v1` e `aether.context-projection.v1`) |

---

## Clarity Score Breakdown

| Element | Score (0-3) | Notes |
| :--- | :---: | :--- |
| **Problem** | `3/3` | Articulação direta da lacuna pós-R1 (outputs `25k+` sem Blob Store/FTS5/`OutputFilter` e janela sem controle dinâmico `TCP/AIMD + Lacuna`/histerese) e seu impacto em evidências, tokens e KV Cache |
| **Users** | `3/3` | Três personas concretas (operador/harness, implementadores `R4`/`R3`/`R5`, auditoria/governança Olimpo) com dores claras e acionáveis |
| **Goals** | `3/3` | MoSCoW exaustivo cobrindo `AE-02`, `AE-05`, Blob Store atômico NTFS/POSIX, SQLite FTS5 (`Artifact`/`D3_TCP_MICRO_FOLD`), `OutputFilter` `Snip` XOR `RTK`, `tcp_window_step`, histerese, `COMPACTION` D3 puro, 5 subcomandos CLI, `ADR-004`/`ADR-005` e todos os 11 itens `BL-R1-*` |
| **Success** | `3/3` | 10 critérios objetivos e mensuráveis (`3` fixtures `>= 31k` tokens com SHA-256 idêntico, `>= 100` runs `fast-check`, `0` rewrites concorrentes, `< 500ms`, `11/11` `BL-R1-*`, `40/40` R0/R1 verdes, gate `>= 90`) |
| **Scope** | `3/3` | Fronteiras explícitas com exclusão de `R4`, `R3`, `R5`, LLM `D2`, `graph.db` e daemon, além de pitfall Node `v24.19.0`, PowerShell 5.1, sem `git push` e LF line endings |
| **Total** | **`15/15`** | **HIGH — pronto para `/design`** |

**Minimum to proceed: 12/15** (meta solicitada pelo orquestrador: `>= 14/15` — atendida com `15/15`)

---

## Open Questions

None - ready for Design.

*(Decisões detalhadas de implementação — parâmetros numéricos default de histerese/AIMD, formato exacto de `artifact://sha256/...`, layout de sharding de diretórios do Blob Store, estratégia de retry/backoff bounded para `EPERM`/`EBUSY`, schema JSON de saída de `output`/`window`, uso exato de `UNIQUE` no DDL `context_items` para `BL-R1-06` e fronteira exata do *seam* `D2` em `ADR-005` — serão fechadas com consulta ao **Context7 MCP** na Fase 2 `/design`.)*

---

## Revision History

| Version | Date | Author | Changes |
| :--- | :--- | :--- | :--- |
| `1.0` | `2026-12-23` | `define-agent` | Especificação inicial do Round 2 (`R2-TCP-AIMD-OUTPUT-PLANE`, `AE-02`/`AE-05`, 100% `D3`), derivada de `ROUND_CONTROL.md`, `BRAINSTORM_AETHER_CLI.md`, `SHIPPED_2026-12-22.md` (R1, incluindo backlog `BL-R1-01`, `BL-R1-03..BL-R1-12`), contratos R0/R1 e fixtures `tests/fixtures/outputs/` no baseline `3a7c695`. Clarity Score `15/15`. |

---

## Next Step

**Ready for:** `/design .agents/sdd/features/DEFINE_R2_TCP_AIMD_OUTPUT_PLANE.md` (incluindo validação via **Context7 MCP** e publicação de `design/ADR-004-output-filter-and-atomic-blob-store.md` e `design/ADR-005-d3-compaction-vs-d2-seam.md`).
