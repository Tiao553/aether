# DEFINE: Round 4 — Continuity, Telemetry & Benchmark (`R4-CONTINUITY-TELEMETRY`)

> Implementar a continuidade determinística de sessão (`Checkpoint` e `restore` com revalidação de revisão, escopo e `themis.TaskAuthorization/v3`, `AE-07`), telemetria append-only `aether.MetricEvent/v1` em NDJSON alinhada a OpenTelemetry (deduplicada por `event_id`, *redaction* automática de segredos e `"UNKNOWN"` explícito para métricas não observáveis) e runner reproduzível de benchmark sobre o workload de fixtures do MVP F1-A (`AE-08`), 100% determinístico (`D3`), com comandos CLI `aether session checkpoint|restore --json` e `aether benchmark run --json`, fechando formalmente a **Onda 1 (MVP F1-A)** e incorporando os itens selecionados do backlog `LOW` do Round 2 (`BL-R2-01`, `BL-R2-04`, `BL-R2-05`, `BL-R2-07`, `BL-R2-09`, `BL-R2-10`).

## Metadata

| Attribute | Value |
| :--- | :--- |
| **Feature** | `R4-CONTINUITY-TELEMETRY` (Round 4 — Onda 1 / **Fechamento Formal do MVP F1-A**, 100% `D3`) |
| **Date** | `2026-12-23` |
| **Author** | `define-agent` |
| **Status** | `✅ Shipped` *(2026-12-23, `v0.4.0-r4`)* |
| **Clarity Score** | `15/15` |
| **Baseline** | Branch `master`, commit `61ec81a` (`v0.3.0-r2` / `r2-tcp-aimd-output-plane`, `62/62` testes verdes em `16/16` suítes, `97.08/100 PASS`) |
| **Runtime** | Node.js `v24.19.0` (SQLite `3.53.3`, FTS5 nativo; `StatementSync.prototype.close` e `fs.constants.O_NOFOLLOW` ausentes no Windows), Windows 11 / PowerShell 5.1 + Git Bash 5.3 / Linux |
| **Source** | [BRAINSTORM_AETHER_CLI.md](./BRAINSTORM_AETHER_CLI.md), [ROUND_CONTROL.md](../../../design/ROUND_CONTROL.md), [SHIPPED_2026-12-23.md](../archive/R2-TCP-AIMD-OUTPUT-PLANE/SHIPPED_2026-12-23.md), [ADR-001](../../../design/ADR-001-r05-envelope-and-exit-codes.md), [ADR-002](../../../design/ADR-002-sqlite-driver-windows-node-lts.md), [ADR-003](../../../design/ADR-003-deterministic-token-counter.md), [ADR-004](../../../design/ADR-004-output-filter-and-atomic-blob-store.md), [ADR-005](../../../design/ADR-005-d3-compaction-seam.md), [aether.metric-event.v1.schema.json](../../../contracts/aether.metric-event.v1.schema.json), [themis.task-authorization.v3.schema.json](../../../contracts/external/themis.task-authorization.v3.schema.json), [r05.envelope.v1.schema.json](../../../contracts/r05.envelope.v1.schema.json), [check-secrets.mjs](../../../scripts/check-secrets.mjs) e Arquitetura Aether `v0.4` (`AE-07`, `AE-08`) |

---

## Problem Statement

Com os Rounds 0, 1 e 2 entregues, a CLI `aether` já valida contratos `R05`, admite contexto `L0–L3` com CAS e estabilidade de prefixo `L0+L1`, armazena outputs `25k+` no Blob Store imutável SHA-256 indexado em FTS5 e controla pressão de janela via `TCP/AIMD + Lacuna` (`COMPACTION` `D3` apenas *sinalizando* `checkpoint_renew_required: true`). Contudo, faltam os dois pilares finais para fechar o **MVP F1-A**: (1) **continuidade segura de sessão (`AE-07`)** — sem `Checkpoint` persistido e `restore` com revalidação determinística de revisão, escopo e `themis.TaskAuthorization/v3`, uma sessão restaurada de cache quente pode executar sob autorização revogada/expirada, revisão obsoleta ou repetir side effects; e (2) **telemetria auditável e baseline reproduzível (`AE-08`)** — sem log append-only `aether.MetricEvent/v1` NDJSON deduplicado por `event_id`, com *redaction* de segredos e `"UNKNOWN"` explícito (nunca `0` fabricado), além de um runner `aether benchmark run --json`, não há como comprovar objetivamente o custo líquido completo do MVP F1-A nem auditar segurança operacional.

---

## Target Users

| User | Role | Pain Point |
| :--- | :--- | :--- |
| **Engenheiro / Harness consumidor da CLI `aether`** | Operador de sessões longas que transitam por `COMPACTION` (`checkpoint + renew` `D3`) ou reinícios de sessão | Precisa retomar sessões sem perder `L0`/`L1`/estado `TCP/AIMD`, sem reexecutar side effects já concluídos e com bloqueio imediato caso a revisão ou `TaskAuthorization/v3` tenham mudado/sido revogados. |
| **Auditor de Segurança e Operações (Olimpo)** | Guardião de privacidade, rastreabilidade de custos e confiabilidade de métricas | Precisa de logs NDJSON append-only livres de segredos vazados, sem métricas fabricadas como `0` quando não observáveis (`"UNKNOWN"` explícito) e com deduplicação idempotente contra reentregas. |
| **Responsáveis por Onda 2 (`R3`, `R5`) e Go/No-Go do MVP F1-A** | Avaliadores do baseline de eficiência antes de acoplar `CTX` (`ripgrep`/`Tree-sitter`) ou harnesses reais | Precisam de `aether benchmark run --json` reproduzível sobre as fixtures canônicas do MVP F1-A medindo custo líquido completo (tokens ativos, lacuna livre, cache read/write, taxa de restore, latência e memória). |

---

## Goals

Requisitos priorizados com MoSCoW para o Round 4:

| Priority | Goal |
| :--- | :--- |
| **MUST** | **`AE-07` — `Checkpoint` Determinístico Persistido:** implementar caso de uso `checkpoint` (`src/application/checkpoint.ts`) que captura snapshot imutável e consistente da sessão em SQLite `STRICT` (`checkpoints` aditiva, zero mutação destrutiva nas tabelas R1/R2) sob transação com verificação CAS (`expected_revision`), registrando `checkpoint_id`, `session_id`, `scope` (`workspace_id`, `project_id`, `role`), `revision`, `prefix_digest`, `window_state`, estado `TCP/AIMD` (`cwnd_l3`, `ssthresh_l3`, `lacuna_ratio`), `authorization_id`/`task_id`/`task_revision_digest` de `themis.TaskAuthorization/v3`, `context_items_digest` (SHA-256 canônico da projeção/itens), `checkpoint_digest` (SHA-256 do snapshot) e metadado de idempotência (`completed_side_effect_ids` ou flag de não repetição) — **100% `D3`**, sem resumo LLM (`D2`). |
| **MUST** | **`AE-07` — `Restore` com Revalidação Determinística Obrigatória (Zero Side Effects em Falha):** implementar caso de uso `restore` (`src/application/restore.ts`) que **sempre** revalida antes de restaurar ou produzir qualquer mutação no banco/estado da sessão: (1) validação **Ajv 2020-12 strict** de `themis.TaskAuthorization/v3` (exit `2` se inválido/versão incompatível); (2) **status da autorização** (`status === 'active'`; `'revoked'` ou `'expired'` bloqueiam explicitamente **mesmo com cache quente**); (3) **expiração temporal determinística** (`now` injetável em modo `D3`: `Date.parse(expires_at) <= Date.parse(now)` ou `issued_at > expires_at` bloqueiam); (4) **escopo exato** (`workspace_id`, `project_id` e `role` idênticos entre checkpoint, requisição e autorização); (5) **mudança material de revisão** (divergência em `revision`, `task_revision_digest`, `prefix_digest` ou `checkpoint_digest` entre checkpoint e estado/autorização atual exige revalidação / falha deterministicamente); e (6) **proteção contra repetição de side effects** (`allow_side_effects: false` por padrão no restore, preservando registros já concluídos e operando atomicamente). |
| **MUST** | **`AE-08` — Log Append-Only `aether.MetricEvent/v1` (NDJSON, OpenTelemetry-alinhado, Deduplicado):** implementar `src/adapters/telemetry/telemetry-ndjson.ts` (atrás de port `src/ports/telemetry-sink.ts`) gravando 1 objeto JSON por linha (UTF-8, **LF**) em arquivo NDJSON append-only com deduplicação idempotente por `event_id` (persistida em tabela SQLite `STRICT` ou índice determinístico para sobreviver a reinícios de processo). Cada linha de evento `aether.MetricEvent/v1` deve respeitar **estritamente** [aether.metric-event.v1.schema.json](../../../contracts/aether.metric-event.v1.schema.json) (`additionalProperties: false` — sem campos extras injetados dentro do objeto `v1`). Alinhamento OpenTelemetry (nomes semânticos/mapeamento de atributos como `gen_ai.usage.*` / `session.id` / `aether.*`) é exposto como projeção/envelope separado ou mapeamento documentado no `/design` sem quebrar o schema `v1`. |
| **MUST** | **`AE-08` — *Redaction* Automática de Segredos e Valor `"UNKNOWN"` Explícito:** implementar `src/adapters/telemetry/redactor.ts` reutilizando e alinhando-se a `redactMessage()`/`redactValue()` (`src/contracts/exit-codes.ts`) e a todos os padrões de [check-secrets.mjs](../../../scripts/check-secrets.mjs) (`private-key-header`, `aws-access-key-id`, `github-classic-token`, `github-fine-grained-token`, `slack-token`, `google-api-key`, `openai-style-key`, `Bearer`/`Basic`/`Digest`/`Token`, `cookie`/`set-cookie`, `x-api-key`, `SECRET_KEY_PATTERN`, URL userinfo `://user:pass@`). Toda métrica não observável (`cache_read`, `cache_write`, `latency_ms`, `restore_count` em `aether.MetricEvent/v1`, bem como métricas opcionais do benchmark) **deve** ser emitida literalmente como **`"UNKNOWN"`** — **nunca `0` fabricado**, `null` ou omitida quando obrigatória. |
| **MUST** | **`AE-08` — Runner Reproduzível de Benchmark (`aether benchmark run --json`):** implementar `src/application/benchmark.ts` executando ponta a ponta sobre o workload de fixtures do MVP F1-A (`tests/fixtures/outputs/{pytest-fail,tsc-fail,git-diff}.log`, `tests/fixtures/sessions/{session-pressure-01,session-revocation-02}.json`, `tests/fixtures/r1/` e `tests/fixtures/contracts/valid/themis.task-authorization.v3.valid.json`) com ambiente efêmero isolado (`tempdir`), medindo e reportando custo líquido completo: tokens ativos (`active_tokens`), lacuna livre (`lacuna_tokens`), `cache_read`, `cache_write`, taxa de restore (`restore_rate` e `restore_count`), latência (`latency_ms` por etapa e agregada), memória (`rss_bytes`/`heap_used_bytes` — ou `"UNKNOWN"` se não observável), redução de tokens do `OutputFilter` (`snip` / `rtk`), taxa de deduplicação `SHA-256` e contadores de retry NTFS (`BL-R2-10`), além do veredito de cenário de revogação. Todos os campos não observáveis emitidos como `"UNKNOWN"`. Saída estruturada em contrato aditivo dedicado (`aether.BenchmarkReport/v1`, mantendo `r05.Envelope/v1` e congelamento dos 9 schemas R0). |
| **MUST** | **Comandos CLI `aether session` e `aether benchmark`:** expor `aether session checkpoint --json`, `aether session restore --json` e `aether benchmark run --json` com roteamento *lazy* em `src/cli/index.ts` (zero carregamento antecipado de `node:sqlite`, `Ajv2020`, Blob Store ou telemetry nos comandos que não os usam), `argv` explícito sem interpolação de shell, `stdout` contendo exatamente `1` documento JSON válido em modo máquina, diagnósticos exclusivamente em `stderr`, exit codes canônicos do `ADR-001` (`0/2/3/4/5/6`) e cold start `< 500ms` por comando no Windows 11 / Node `v24.19.0`. Atualizar `manifest.yaml` (seção `active_r4`, movendo `session checkpoint|restore` e `benchmark run` de `planned`), `describe --json` e `help`. |
| **MUST** | **4 Testes Negativos Obrigatórios + Cobertura E2E:** (1) revogação de `themis.TaskAuthorization/v3` com cache quente falha explicitamente antes de restaurar sessão (zero side effects); (2) mudança material de revisão entre checkpoint e restore exige revalidação / falha deterministicamente; (3) *redaction* impede vazamento de segredos sintéticos no NDJSON (**construídos dinamicamente via concatenação** nos testes para não disparar `detect-private-key`/`scripts/check-secrets.mjs`); (4) `"UNKNOWN"` explícito para métricas não observáveis (nunca `0` fabricado). Além disso: deduplicação idempotente de `event_id`, expiração de autorização, divergência de escopo (`workspace_id`/`project_id`/`role`) e execução reproduzível do benchmark sobre o workload F1-A. |
| **SHOULD** | **Backlog `LOW` do Round 2 (Seleção R4 — `6/12` itens):** incorporar `BL-R2-01`, `BL-R2-04`, `BL-R2-05`, `BL-R2-07`, `BL-R2-09` e `BL-R2-10` — ver tabela completa *R2 LOW Backlog Mapping* abaixo (os outros `6/12` ficam explicitamente deferidos para R3 / Onda 2). |
| **COULD** | **Filtro opcional de janela/sessão e formato OTel-mapping no `benchmark run`:** suportar flag opcional `--output <path>` em `aether benchmark run --json` (com validação `lstatSync` + contenção contra traversal/symlink) para gravar o relatório e/ou stream NDJSON de eventos emitidos durante o benchmark, preservando `stdout` JSON puro. |

**Priority Guide:**
- **MUST** = O Round 4 falha (e o MVP F1-A não fecha) sem isso.
- **SHOULD** = Planejado para o Round 4 (itens selecionados de `BL-R2-*`); qualquer diferimento pontual exige justificativa explícita no `/design` ou `/validate`.
- **COULD** = Conveniência incremental; não pode quebrar compatibilidade reversa nem o SLA `< 500ms`.

---

## Success Criteria

Resultados mensuráveis (todos verificáveis por execução direta na Fase 3.5 `/validate`):

- [ ] **Checkpoint & Restore Round-Trip Determinístico (`AE-07`):** dada uma sessão ativa com itens `L0–L3`, `window_state` e `themis.TaskAuthorization/v3` válido (`status: "active"`, não expirado, escopo compatível), `aether session checkpoint --json` seguido de `aether session restore --json` restaura integralmente `revision`, `window_state`, `prefix_digest`, estado `TCP/AIMD` e `cache_prefix_intact: true`, com `exit 0`, `stderr === ''`, `checkpoint_digest` verificado e `side_effects_replayed: 0` (`allow_side_effects: false`).
- [ ] **Teste Negativo #1 — Revogação de Autorização com Cache Quente:** reproduzindo `tests/fixtures/sessions/session-revocation-02.json` (`checkpoint` com `status: "active"` em `revision: 5`, atualização da autorização para `status: "revoked"` em `revision: 6`, tentativa de `restore`), o comando bloqueia explicitamente **antes** de restaurar a sessão ou alterar estado no SQLite (`exit 3`, `status: "blocked"`, `reason` determinístico `authorization_revoked`, `side_effects_replayed: 0`, `stderr === ''`). Caso `status: "expired"` ou `expires_at <= now`, bloqueia igualmente (`authorization_expired`, `exit 3`, zero mutação).
- [ ] **Teste Negativo #2 — Mudança Material de Revisão Entre Checkpoint e Restore:** quando `revision`, `task_revision_digest`, `prefix_digest` ou `checkpoint_digest` divergem materialmente entre o checkpoint salvo e a autorização/estado alvo no restore, a operação recusa restaurar silenciosamente e falha deterministicamente exigindo revalidação (`exit 3` ou `4` — decisão exata mapeada em `Data Contract` e fechada no `/design`, zero mutação parcial no SQLite).
- [ ] **Teste Negativo #3 — *Redaction* Sem Vazamento no NDJSON:** submetendo segredos sintéticos de todas as famílias cobertas por `redactMessage()` e `scripts/check-secrets.mjs` (**construídos dinamicamente via concatenação** no código de teste — zero literais que acionem `detect-private-key`/`scripts/check-secrets.mjs`), `0` bytes do segredo bruto aparecem no arquivo NDJSON gerado, em `stdout` ou em `stderr`. `npm run secrets:check` (ou `node scripts/check-secrets.mjs`) retorna exit `0`.
- [ ] **Teste Negativo #4 — `"UNKNOWN"` Explícito (Nunca `0` Fabricado):** quando `cache_read`, `cache_write`, `latency_ms` ou `restore_count` não são observáveis na origem, o evento NDJSON `aether.MetricEvent/v1` e o relatório `aether.BenchmarkReport/v1` emitem literalmente **`"UNKNOWN"`** (validado via Ajv 2020-12 strict contra `ObservableInt`/`ObservableNumber`), **nunca** `0`, `0.0` ou `null`. `0` é permitido apenas quando efetivamente observado (`=== 0`).
- [ ] **Append-Only & Deduplicação Idempotente por `event_id`:** reenviar o mesmo `event_id` `N >= 2` vezes produz exatamente `1` linha gravada no log NDJSON (sem sobrescrever/truncar linhas anteriores), retornando sinalização determinística `deduplicated: true` na segunda tentativa; duas execuções em processos CLI distintos preservam deduplicação persistente.
- [ ] **Conformidade Estrita de Contratos (`aether.MetricEvent/v1` & `themis.TaskAuthorization/v3`):** `100%` das linhas do NDJSON validam em modo Ajv 2020-12 strict contra `contracts/aether.metric-event.v1.schema.json` (`additionalProperties: false`); `100%` dos payloads de autorização validam contra `contracts/external/themis.task-authorization.v3.schema.json` (versão/campo inválido falha com exit `2` e zero efeitos). Os 9 schemas R0 permanecem intactos e compatíveis.
- [ ] **Runner de Benchmark Reproduzível (`AE-08`):** `aether benchmark run --json` executa integralmente sobre as fixtures F1-A sem rede, sem LLM e sem estado global residual; duas execuções com o mesmo `--now` (ou relógio injetável) e mesmos parâmetros produzem métricas determinísticas idênticas (`active_tokens`, `lacuna_tokens`, `reduction_ratio`, `restore_count`, `restore_rate`, `revocation_blocked`, `dedup_hit_rate`, `ntfs_retry_count`), com latência/memória reais ou `"UNKNOWN"` explícito.
- [ ] **CLI, Exit Codes & Cold Start `< 500ms`:** `aether session checkpoint --json`, `aether session restore --json` e `aether benchmark run --json` emitem exatamente `1` JSON válido em `stdout` e `stderr === ''` em exit `0/3/4`; exit `2/5/6` emitem `stdout` vazio e `stderr` JSON redigido; cold start de todos os comandos ativos (`R0`, `R1`, `R2`, `R4`) `< 500ms` no Windows 11 / Node `v24.19.0`.
- [ ] **Backlog `BL-R2-*` & Não-Regressão:** `6/6` itens `BL-R2-*` designados ao R4 (`BL-R2-01`, `BL-R2-04`, `BL-R2-05`, `BL-R2-07`, `BL-R2-09`, `BL-R2-10`) implementados e comprovados; `6/6` itens restantes claramente registrados como deferidos para R3 / Onda 2; `62/62` testes R0/R1/R2 continuam verdes + novos testes R4; `0` erros TS (`src/` e `tests/`); `0` `stmt.close()`; `0` uso direto de `fs.constants.O_NOFOLLOW` sem guarda condicional no Windows; `0` imports de CLIs irmãs do Olimpo (Gate V9); arquivos `.md`/`.ts`/`.json`/`.ndjson` com LF e newline final; gate `/validate` com score **`>= 90` por dimensão** e veredito **`PASS`**, fechando formalmente o **MVP F1-A**.

---

## R2 LOW Backlog Mapping (`BL-R2-*` — 12/12 Contabilizados)

Todos os `12` itens `LOW` residuais registrados em [SHIPPED_2026-12-23.md](../archive/R2-TCP-AIMD-OUTPUT-PLANE/SHIPPED_2026-12-23.md) estão explicitamente classificados abaixo:

### Entram no Round 4 (`6/12`)

| Backlog ID | Origem / Local | Escopo no R4 | Verificação no R4 |
| :--- | :--- | :--- | :--- |
| **`BL-R2-01`** | `GAP-13` — `src/domain/state-machine.ts` | **`SHOULD`** — remover fallback hardcoded `compactionReason: 'l0_l1_prefix_saturated'` ao permanecer em `COMPACTION`, preservando `previous.compactionReason` (ou reason explícito do gatilho) mantendo compatibilidade com o seam `D3`/`D2` (`ADR-005`). | Teste unitário verificando preservação da razão de compactação (`l3_exhausted_safe_boundary` vs `l0_l1_prefix_saturated`) em turnos subsequentes já em `COMPACTION`. |
| **`BL-R2-04`** | `GAP-16` — `src/cli/commands/{output,window}.ts`, `src/cli/index.ts` | **`SHOULD`** — extrair helpers comuns de CLI (`src/cli/shared.ts`: leitura stdin/arquivo com `lstatSync`, parsing `--json`, emissão `stdout`/`stderr`, validação de escopo) ao plugar os novos comandos `session` e `benchmark`, reduzindo tamanho e duplicação em `src/cli/index.ts`. | Verificação estrutural de `src/cli/shared.ts` + suíte CLI existente/nova verde e cold start `< 500ms`. |
| **`BL-R2-05`** | `GAP-17` — `src/application/admit.ts` | **`SHOULD`** — persistir `window_states` dentro de `commitAdmission` para que `aether session checkpoint` sempre capture o estado dinâmico `TCP/AIMD` consistente após admissões (especialmente quando `min_stable_turns > 1`). | Teste de integração `context admit` → `session checkpoint` validando `window_states` persistido e coerente. |
| **`BL-R2-07`** | `GAP-20` / `SEC-02` — `src/cli/commands/{context-admit,contracts-validate}.ts` | **`SHOULD`** — quick-win de hardening: padronizar `statSync` → `lstatSync` nos comandos R0/R1 para paridade de proteção symlink/TOCTOU com `output`, `window`, `session` e `benchmark`. | Scan estático + teste negativo com symlink/input inválido em `context-admit`/`contracts-validate`. |
| **`BL-R2-09`** | `GAP-23` / `SEC-05` — `src/application/window-control.ts` | **`SHOULD`** — unificar exit code de `session_id` cross-scope (`6` vs `2`) entre `window`, `session checkpoint` e `session restore` (fixar contrato único canônico no `/design`, recomendação: alinhar ao padrão de `output-restore` / `ADR-001` sem vazar metadados do outro escopo). | Teste negativo validando exit code idêntico e ausência de vazamento cross-scope em `window inspect|maintain` e `session checkpoint|restore`. |
| **`BL-R2-10`** | `GAP-24` / `OPS-06` — `src/adapters/blob/atomic-blob-store.ts` | **`SHOULD`** — expor contadores determinísticos de retry NTFS (`EPERM`/`EBUSY`) e hits de deduplicação `SHA-256` em `AtomicBlobStore` para consumo pelo runner de benchmark e telemetria NDJSON (`aether.BenchmarkReport/v1` / envelope estendido — **sem** poluir `aether.MetricEvent/v1` congelado com `additionalProperties: false`). | Teste de integração verificando `ntfs_retry_count` e `dedup_hit_rate` (ou `"UNKNOWN"` quando não aplicável). |

### Deferidos para Round 3 / Onda 2 (`6/12`)

| Backlog ID | Origem / Local | Motivo do Deferimento (R3 / Onda 2) |
| :--- | :--- | :--- |
| **`BL-R2-06`** | `GAP-18` — `src/adapters/fixture-providers/fixture-providers.ts` (`realpathSync` ancestral) | Hardening complementar de provider de fixtures; não impacta `AE-07`/`AE-08` nem bloqueia o fechamento F1-A. Revisitar junto ao plano `CTX` (`R3`). |
| **`BL-R2-11`** | `GAP-25` — `aether output gc` (mark-and-sweep de `.blob` órfãos) | Novo subcomando operacional de coleta de lixo sobre o Blob Store; fora do escopo `AE-07`/`AE-08` (risco de ampliar superfície CLI e exigir nova política de retenção). Deferido para `R3` / Onda 2. |
| **`BL-R2-12`** | `GAP-26b` — opção programática `maxBytes` em `AtomicBlobStoreOptions` | A CLI já impõe o teto de `10 MiB`; ajuste de API programática é mais pertinente ao acoplamento `CTX` (`R3`). |
| **`BL-R2-13`** | `Code LOW-01` (P2) — extrair `buildSafeFts5Query` e desacoplar `ProcessError` de `src/ports/` | Refatoração transversal de ports R2 que exige tocar múltiplos adapters/testes sem ganho funcional em `AE-07`/`AE-08`. Deferido para `R3`. |
| **`BL-R2-14`** | `Code LOW-02` (P2) — instanciar `AtomicBlobStore` só no branch URI em `output.ts` e unificar `engine`/`engines` em `window.ts` | Higiene interna dos comandos R2 (`output`/`window`); deferido para `R3` (exceto se tocado marginalmente na extração de `src/cli/shared.ts` do `BL-R2-04`). |
| **`BL-R2-15`** | `Code LOW-03` (P2) — compartilhar `PY_PASSED_RE` e `HEADER_META_RE` via `metadata-extractor.ts` | Deduplicação cosmética interna de `src/adapters/output-filter/`; fora do escopo `AE-07`/`AE-08`. Deferido para `R3`. |

---

## Acceptance Tests

| ID | Scenario | Given | When | Then |
| :--- | :--- | :--- | :--- | :--- |
| **AT-401** | `checkpoint` → `restore` determinístico com autorização ativa | Sessão ativa (`revision: 5`, `L0–L3` populados, `window_states` persistido) e `themis.TaskAuthorization/v3` válido (`status: "active"`, `expires_at > now`, mesmo `scope` e `task_revision_digest`) | Executar `aether session checkpoint --json` e em seguida `aether session restore --json` (com `--now` fixo e `allow_side_effects: false`) | Exit `0` em ambos; `stderr === ''`; `checkpoint` retorna `checkpoint_id`, `checkpoint_digest` (`sha256:...`), `revision: 5`, `prefix_digest`; `restore` restaura integralmente estado e `window_state`, confirma `cache_prefix_intact: true`, `authorization_status: "active"` e `side_effects_replayed: 0`. |
| **AT-402** | **[Negativo #1]** Revogação de `themis.TaskAuthorization/v3` com cache quente | Trace `tests/fixtures/sessions/session-revocation-02.json`: checkpoint criado com `status: "active"` em `revision: 5` e cache/sessão quente; autorização atualizada para `status: "revoked"` em `revision: 6` | Executar `aether session restore --json` | Bloqueia **explicitamente antes** de restaurar a sessão ou aplicar qualquer side effect (`exit 3`, `status: "blocked"`, `reason: "authorization_revoked"`, `side_effects_replayed: 0`, `stderr === ''`); snapshot SQLite permanece intacto. |
| **AT-403** | Expiração temporal de `themis.TaskAuthorization/v3` (D3 relógio injetável) | Checkpoint válido com `expires_at: "2026-12-23T14:00:00.000Z"` e `status: "active"` (ou `status: "expired"`) | Executar `aether session restore --json` com `--now "2026-12-23T14:00:00.000Z"` (limite exato) e `"2026-12-23T14:00:01.000Z"` | Exit `3`, `status: "blocked"`, `reason: "authorization_expired"`, `side_effects_replayed: 0`, `stderr === ''`; zero mutação no banco. |
| **AT-404** | **[Negativo #2]** Mudança material de revisão entre checkpoint e restore | Checkpoint salvo com `revision: 5`, `task_revision_digest: sha256:ccc...` e `prefix_digest: sha256:aaa...`; no restore, (a) `task_revision_digest` muda para `sha256:ddd...`, ou (b) `expected_revision` / revisão atual diverge materialmente, ou (c) `checkpoint_digest` é adulterado | Executar `aether session restore --json` | Falha deterministicamente exigindo revalidação antes de qualquer mutação (sem restaurar estado obsoleto nem repetir side effects); `task_revision_digest` divergente e `checkpoint_digest` corrompido bloqueiam explicitamente (`exit 3`/`6` conforme tabela canônica definida no `/design`); conflito de `expected_revision` retorna `exit 4` (`CAS_REVISION_CONFLICT`). |
| **AT-405** | Isolamento de escopo (`workspace_id`, `project_id`, `role`) no checkpoint/restore | Checkpoint pertencente a `ws-01/proj-a/builder` | Tentar `aether session restore --json` com escopo `ws-01/proj-b/builder` ou `ws-01/proj-a/reviewer` (ou autorização emitida para `proj-b`) | Bloqueio explícito sem vazar conteúdo, itens `L0–L3` ou `prefix_digest` do outro escopo (`side_effects_replayed: 0`); exit code unificado conforme `BL-R2-09`. |
| **AT-406** | Não repetição de side effects no restore (`idempotency`) | Checkpoint registrando `completed_side_effect_ids: ["fx-001", "fx-002"]` e requisição de restore com `allow_side_effects: false` (default) | Executar `aether session restore --json` duas vezes consecutivas | Ambas as execuções concluem com `side_effects_replayed: 0`, `skipped_side_effect_ids` preservando `["fx-001", "fx-002"]` e estado idêntico (`D3`). |
| **AT-407** | Telemetria `aether.MetricEvent/v1` NDJSON append-only & conformidade Ajv | Log NDJSON vazio e eventos válidos (com e sem campos `"UNKNOWN"`) | Emitir 3 eventos distintos e validar cada linha com Ajv 2020-12 strict contra `contracts/aether.metric-event.v1.schema.json` | Arquivo tem exatamente 3 linhas JSON terminadas em `\n` (LF); `100%` válidas no schema (`additionalProperties: false`); linhas anteriores nunca truncadas/sobrescritas. |
| **AT-408** | Deduplicação idempotente por `event_id` entre processos | Mesmo `event_id: "met-idem-01"` emitido 2x no mesmo processo e 1x em novo processo apontando para o mesmo SQLite/NDJSON | Gravar eventos via `TelemetrySink` / CLI | Exatamente `1` ocorrência de `"met-idem-01"` no arquivo NDJSON; chamadas subsequentes retornam `deduplicated: true` sem duplicar linha nem lançar erro. |
| **AT-409** | **[Negativo #3]** *Redaction* impede vazamento de segredos sintéticos no NDJSON | Strings contendo segredos sintéticos **construídos dinamicamente via concatenação** em runtime (ex.: `['ghp', '_', 'x'.repeat(36)].join('')`, `['AKIA', '0123456789ABCDEF'].join('')`, `['sk', '-', 'z'.repeat(24)].join('')`, `['-----BEGIN ', 'PRIVATE KEY-----'].join('')`, `['Bearer', ' ', 'tok123'].join('')`, `['x-api-key', ': ', 'k999'].join('')`, `['cookie', ': ', 'sid=abc'].join('')`, URL com credencial) — **zero literais estáticos** | Passar payloads por `redactor` / `telemetry-ndjson` e também por mensagens de erro `stderr` | `0` ocorrências dos segredos brutos no NDJSON, em `stdout` e em `stderr`; placeholders `[REDACTED*]` presentes; `node scripts/check-secrets.mjs` sobre os arquivos de teste retorna exit `0`. |
| **AT-410** | **[Negativo #4]** `"UNKNOWN"` explícito para métricas não observáveis (nunca `0` fabricado) | Coleta de métrica onde `cache_read`, `cache_write`, `latency_ms` e/ou `restore_count` estão ausentes/`undefined`/`null` (não observáveis) | Emitir `aether.MetricEvent/v1` e gerar relatório `aether.BenchmarkReport/v1` | Campos não observáveis saem literalmente como `"UNKNOWN"` (nunca `0`, `0.0` ou `null`); `active_tokens` e `lacuna_tokens` (sempre observáveis pelo domínio `D3`) permanecem inteiros `>= 0`; validação Ajv 2020-12 strict passa. |
| **AT-411** | Runner reproduzível `aether benchmark run --json` sobre workload F1-A | Fixtures canônicas `tests/fixtures/outputs/{pytest-fail,tsc-fail,git-diff}.log`, `tests/fixtures/sessions/{session-pressure-01,session-revocation-02}.json` e `tests/fixtures/r1/` | Executar `aether benchmark run --json` duas vezes com `--now` fixo e ambiente isolado | Exit `0`, `stderr === ''`; retorna JSON `aether.BenchmarkReport/v1` completo cobrindo tokens ativos, lacuna livre, `cache_read`/`cache_write` (`"UNKNOWN"` quando simulado sem provider real), taxa de restore, latência, memória (real ou `"UNKNOWN"`), redução `Snip`/`RTK`, `dedup_hit_rate`, `ntfs_retry_count` e `revocation_blocked: true`; métricas determinísticas idênticas entre execuções; zero resíduo fora do tempdir. |
| **AT-412** | CLI `aether session` & `aether benchmark` — contratos, exit codes e cold start | Invocações válidas, JSON/schema inválido (incluindo versão `TaskAuthorization/v2`), flag desconhecida e medição de cold start no Windows 11 / Node `v24.19.0` | Executar os 3 subcomandos com `--json` | Exit `0` (sucesso), `2` (schema/args inválido, `stdout` vazio, `stderr` JSON, zero side effects), `3` (autorização revogada/expirada/L0), `4` (CAS conflict), `6` (erro operacional); `manifest.yaml` lista `active_r4`; cold start `< 500ms` por comando (lazy imports preservados). |
| **AT-413** | Fechamento do backlog `BL-R2-*` selecionado para R4 (`6/6`) | Implementação R4 completa | Executar testes direcionados e scans estáticos para `BL-R2-01`, `BL-R2-04`, `BL-R2-05`, `BL-R2-07`, `BL-R2-09`, `BL-R2-10` | `6/6` comprovados (`compactionReason` preservado, `src/cli/shared.ts` extraído, `window_states` persistido em `commitAdmission`, `lstatSync` em R0/R1, exit cross-scope unificado, contadores retry NTFS e dedup SHA-256 expostos); `6/6` deferidos mantidos no escopo `R3`. |
| **AT-414** | Não-regressão R0/R1/R2, compatibilidade Node `v24.19.0`, Windows PowerShell e Gate V9 | Árvore completa `src/`, `tests/`, `contracts/` | Executar `npm run verify` / `verify:r4` e verificações estáticas | `0` erros TS (`tsconfig.json` + `tsconfig.test.json`); `62/62` testes R0/R1/R2 + novos testes R4 verdes; `0` chamadas a `stmt.close()`; `0` uso desprotegido de `fs.constants.O_NOFOLLOW` no Windows; `0` imports de `node:sqlite` fora de `src/adapters/sqlite/`; `0` imports de `../adapters/` em `src/application/`; `0` imports de CLIs irmãs do Olimpo; `0` escopo `R3`/`R5`/`D2`/`graph.db`/daemon; `scripts/check-secrets.mjs` exit `0`; LF + newline final. |

---

## Out of Scope

Explicitamente **NÃO** incluído no Round 4:

- **Resumo semântico LLM (`D2`) em `COMPACTION`:** proibido no MVP F1-A (`ADR-005` mantém apenas o *seam* arquitetural; `COMPACTION` permanece 100% `D3` via `checkpoint + renew`).
- **`R3-CTX-DATA-PLANE` (`AE-03`):** `ripgrep`, `Tree-sitter`/LSP, handles `ctx://path#symbol`, comando `aether ctx read` e endpoint MCP read-only.
- **`R5-HARNESS-ADAPTERS`:** integração real com `GitHub Copilot`, `Antigravity`, `Codex` e `Claude` (`OpenCode` diferido), `LifecycleBridge` e instalação de hooks em hosts reais.
- **Itens `BL-R2-*` deferidos para R3 / Onda 2:** `BL-R2-06`, `BL-R2-11` (`aether output gc`), `BL-R2-12`, `BL-R2-13`, `BL-R2-14`, `BL-R2-15`.
- **`graph.db` compartilhado**, **daemon/broker central residente**, **plugin de distribuição do Olimpo** e **Agent Factory**.
- **Coletor/exportador remoto OpenTelemetry (OTLP HTTP/gRPC):** no R4 a telemetria é estritamente local append-only NDJSON com alinhamento semântico OTel; rede remota é proibida no MVP F1-A.
- **Alteração destrutiva / bump de versão dos 9 schemas congelados R0** (`contracts/`), incluindo `aether.metric-event.v1.schema.json` e `themis.task-authorization.v3.schema.json` (`additionalProperties: false`).

---

## Constraints

| Type | Constraint | Impact |
| :--- | :--- | :--- |
| **Runtime / Pitfalls** | Node.js `v24.19.0` + SQLite `3.53.3` (FTS5 nativo, zero `ExperimentalWarning`); **`StatementSync.prototype.close` NÃO existe** e **`fs.constants.O_NOFOLLOW` é `undefined` no Windows** | Proíbe `stmt.close()` (fechar apenas `db.close()`) e exige checagem condicional de `O_NOFOLLOW` combinada com `lstatSync` + `realpathSync` (padrão do R2). |
| **Platform / Shell** | Windows 11 / NTFS + **PowerShell 5.1** (sem `&&`/`||` em comandos) e compatibilidade POSIX/Linux + Git Bash 5.3 | Comandos em scripts/docs usam `;` e `$LASTEXITCODE` no PS 5.1; scripts Node usam `node:path`/`spawnSync`; **LF + newline final** em todos os arquivos. |
| **Git Safety** | Jamais executar `git push` neste fluxo local | Checkpoints, commits e tags permanecem locais na branch autorizada. |
| **Secret Scanning** | `pre-commit` (`detect-private-key`) e [check-secrets.mjs](../../../scripts/check-secrets.mjs) varrem todo o repositório | Testes negativos de *redaction* **devem** construir segredos sintéticos dinamicamente via concatenação — nunca literais completos em código-fonte ou fixtures. |
| **Contract Freeze (`R0/R1/R2`)** | Todos os 9 schemas em `contracts/` possuem `additionalProperties: false` (`ADR-001`) | **Proibido** adicionar propriedades extras em `aether.MetricEvent/v1` ou mutar `themis.TaskAuthorization/v3` / `r05.Envelope/v1` / `ContextRequest/v1` / `ContextProjection/v1`. Extensões (`BenchmarkReport`, `Checkpoint`, atributos OTel/R2 `ntfs_retry_count`/`dedup_hit_rate`) usam contratos aditivos próprios. |
| **Determinism (`D3`)** | Zero LLM (`D2`), zero rede, zero `localeCompare()`, relógio (`--now`) injetável nos fluxos de expiração/checkpoint/benchmark | Garante repetibilidade byte-a-byte de decisões, hashes (`checkpoint_digest`), deduplicação e métricas de domínio. |
| **Architecture & Encapsulation** | Clean/Hexagonal estrito: `src/domain/` puro (zero I/O); `src/application/` sem imports `../adapters/` nem `node:sqlite`; `node:sqlite` isolado em `src/adapters/sqlite/` | Preserva qualidade `Arch >= 97` atingida no R2. |
| **Performance** | Cold start `< 500ms` por comando CLI no Windows 11 (`~253ms` só de boot `node.exe`) | Preservar dynamic lazy imports por comando em `src/cli/index.ts`; não carregar módulos de telemetria/benchmark/SQLite/Ajv em comandos não relacionados. |
| **Governance** | Gate V9 do Olimpo (zero acoplamento com `atlas`, `themis`, `metis`, `logos` ou `olympo-distribution`; zero daemon; zero `graph.db`) | Autonomia total do repositório `aether` no fechamento do MVP F1-A. |
| **Quality** | Gate `/validate` com score **`>= 90` por dimensão** e veredito **`PASS`** nos 4 crews (`SpecCrew`, `CodeCrew`, `DeliveryCrew`, `CouncilCrew`) | Obrigatório para emitir tag de fechamento do MVP F1-A. |

---

## Technical Context

| Aspect | Value | Notes |
| :--- | :--- | :--- |
| **Deployment Location** | `src/application/` (`checkpoint.ts`, `restore.ts`, `benchmark.ts`, evolução de `admit.ts` para `BL-R2-05` e `window-control.ts` para `BL-R2-09`), `src/ports/` (`telemetry-sink.ts`, evolução aditiva de `sqlite-store.ts`), `src/adapters/` (`telemetry/{telemetry-ndjson,redactor}.ts`, evolução aditiva `sqlite/{schema,sqlite-store}.ts`, contadores em `blob/atomic-blob-store.ts` para `BL-R2-10`), `src/domain/` (ajuste `BL-R2-01` em `state-machine.ts` e funções puras de validação de autorização/revisão se apropriado), `src/cli/` (`shared.ts` para `BL-R2-04`, `commands/{session,benchmark}.ts`, `lstatSync` em `context-admit.ts`/`contracts-validate.ts` para `BL-R2-07`, updates em `index.ts`/`describe.ts`/`help.ts`), `manifest.yaml` (`active_r4`), `tests/{unit,integration,negative}/` | Alinhado à árvore do `ROUND_CONTROL.md` (Seção 3 — Round 4) e preservando fronteiras hexagonais do R2. |
| **KB Domains** | `testing`, `security`, `data-quality`, `observability` (apoio conceitual transversal) + **Context7 MCP obrigatório no `/design`** | Validar APIs reais Node 24 (`node:fs` append/fsync, `process.memoryUsage()`, `performance.now()`) e convenções semânticas OpenTelemetry no `/design`. |
| **IaC Impact** | `None` | CLI local-first; armazenamento local em SQLite WAL + NDJSON append-only. |

---

## Data Contract (Conformidade Exata e Extensões Aditivas — Round 4)

### 1. Contratos Congelados Reutilizados (Sem Mutação — `additionalProperties: false`)

| Contrato | Arquivo / Schema | Regras Obrigatórias no R4 |
| :--- | :--- | :--- |
| **`aether.MetricEvent/v1`** | [contracts/aether.metric-event.v1.schema.json](../../../contracts/aether.metric-event.v1.schema.json) | `required`: `schema`, `event_id`, `session_id`, `timestamp`, `active_tokens` (`int >= 0`), `lacuna_tokens` (`int >= 0`), `cache_read` (`ObservableInt`), `cache_write` (`ObservableInt`), `latency_ms` (`ObservableNumber`), `scope`. Opcional: `restore_count` (`ObservableInt`). `ObservableInt`/`ObservableNumber` aceitam exclusivamente número válido `>= 0` ou a string literal **`"UNKNOWN"`**. **Zero** campos extras neste objeto. |
| **`themis.TaskAuthorization/v3`** | [contracts/external/themis.task-authorization.v3.schema.json](../../../contracts/external/themis.task-authorization.v3.schema.json) | `required`: `schema`, `authorization_id`, `task_id`, `task_revision_digest` (`sha256:<64-hex>`), `scope`, `status` (`"active" \| "revoked" \| "expired"`), `issued_at`, `expires_at`. Revalidação no restore exige: Ajv strict válido + `status === "active"` + `issued_at <= expires_at` + `expires_at > now` + `scope` idêntico + `task_revision_digest` compatível. |
| **`r05.Envelope/v1`** | [contracts/r05.envelope.v1.schema.json](../../../contracts/r05.envelope.v1.schema.json) | `domain_decision`: `BLOCKED_REQUIRED_CONTEXT` (`exit 3`), `CAS_REVISION_CONFLICT` (`exit 4`). `process_error`: `INVALID_SCHEMA_OR_ARGS` (`exit 2`), `PROVIDER_UNAVAILABLE` (`exit 5`), `OPERATIONAL_FAILURE` (`exit 6`). |

### 2. Nova Tabela SQLite `STRICT` Aditiva (a detalhar no `/design`)

| Tabela | Campos Principais | Chaves e Invariantes | PII / Segredo? |
| :--- | :--- | :--- | :--- |
| **`checkpoints`** | `checkpoint_id TEXT`, `session_id TEXT`, `workspace_id TEXT`, `project_id TEXT`, `role TEXT`, `revision INTEGER`, `window_state TEXT`, `prefix_digest TEXT`, `cwnd_l3 INTEGER`, `ssthresh_l3 INTEGER`, `lacuna_ratio REAL`, `authorization_id TEXT`, `task_id TEXT`, `task_revision_digest TEXT`, `completed_side_effects_json TEXT`, `snapshot_json TEXT`, `checkpoint_digest TEXT`, `created_at TEXT` | `PRIMARY KEY (checkpoint_id)`; `FOREIGN KEY (session_id) REFERENCES sessions (session_id)`; índice em `(workspace_id, project_id, session_id, revision)`; `CHECK (revision >= 0)`; `CHECK (length(checkpoint_digest) = 71)` (`sha256:<64-hex>`) | Nunca persistir tokens/segredos crus em `snapshot_json` (aplicar *redaction* se necessário); isolamento estrito por escopo |
| **`telemetry_events_seen`** | `event_id TEXT`, `workspace_id TEXT`, `project_id TEXT`, `session_id TEXT`, `event_digest TEXT`, `recorded_at TEXT` | `PRIMARY KEY (event_id)` (deduplicação idempotente durável entre processos); índice em `(workspace_id, project_id, session_id)` | Apenas IDs/digests, zero payload sensível |

### 3. Fronteira dos Novos Comandos CLI (Todos `--json`)

| Comando | Entrada Principal | Saída (`stdout` JSON) | Exit Codes Relevantes |
| :--- | :--- | :--- | :--- |
| `aether session checkpoint --json` | `session_id`, `scope`, `expected_revision` (CAS), `authorization` (`themis.TaskAuthorization/v3`), opcional `completed_side_effect_ids[]`, opcional `--now` | `checkpoint_id`, `session_id`, `scope`, `revision`, `window_state`, `prefix_digest`, `checkpoint_digest`, `authorization_id`, `task_revision_digest`, `compaction_mode: "D3"`, `created_at` | `0`, `2`, `3`, `4`, `6` |
| `aether session restore --json` | `checkpoint_id` (ou `session_id`), `scope`, `authorization` (`themis.TaskAuthorization/v3`), opcional `expected_revision`, opcional `allow_side_effects` (default `false`), opcional `--now` | Em `0`: estado restaurado + `authorization_status: "active"`, `cache_prefix_intact: true`, `side_effects_replayed: 0`, `skipped_side_effect_ids`, `checkpoint_digest`. Em `3`: decisão de domínio (`authorization_revoked`, `authorization_expired`, `revision_mismatch`, `scope_mismatch`). Em `4`: conflito CAS. | `0`, `2`, `3`, `4`, `6` |
| `aether benchmark run --json` | Workload default (fixtures F1-A do repositório) ou caminho `--fixtures-dir`, opcional `--now`, opcional `--telemetry-path`, opcional `--output` | Relatório aditivo `aether.BenchmarkReport/v1` (tokens ativos, lacuna livre, `cache_read`/`cache_write`, `restore_count`/`restore_rate`, `latency_ms`, memória real ou `"UNKNOWN"`, redução `Snip`/`RTK`, `dedup_hit_rate`, `ntfs_retry_count`, `revocation_blocked`, mapeamento OTel) | `0`, `2`, `6` |

### 4. Alinhamento Entre `redactMessage()` e `scripts/check-secrets.mjs`

| Padrão / Origem | Coberto em `src/contracts/exit-codes.ts`? | Requisito em `src/adapters/telemetry/redactor.ts` |
| :--- | :---: | :--- |
| `private-key-header` / bloco PEM | ✅ | Manter `[REDACTED_PRIVATE_KEY]` (testado via concatenação dinâmica) |
| `aws-access-key-id` (`AKIA[0-9A-Z]{16}`) | ✅ | Manter `[REDACTED_KEY]` |
| `github-classic-token` (`ghp_...`) | ✅ | Manter `[REDACTED_TOKEN]` *(alinhar regex `>= 20` vs `36` sem perder cobertura)* |
| `github-fine-grained-token` (`github_pat_...`) | ✅ | Manter `[REDACTED_TOKEN]` |
| `slack-token` (`xox[baprs]-...`) | ✅ | Manter `[REDACTED_TOKEN]` |
| `google-api-key` (`AIza...`) | ✅ | Manter `[REDACTED_KEY]` |
| `openai-style-key` (`sk-...`) | ✅ | Manter `[REDACTED_KEY]` |
| `Authorization`/`Proxy-Authorization` (`Basic`/`Digest`/`Token`/`Bearer`), `cookie`/`set-cookie`, `x-api-key`, `SECRET_KEY_PATTERN`, `://user:pass@` | ✅ | Reaproveitar integralmente `redactMessage()` / `redactValue()` (fonte única de verdade — zero duplicação divergente) |

### 5. Fixtures Canônicas Existentes (Ancoragem Direta)

| Fixture | Uso no Round 4 |
| :--- | :--- |
| `tests/fixtures/sessions/session-revocation-02.json` | Teste negativo #1 (`AT-402`): `checkpoint.create` (`rev 5`, `active`) → `authorization.update` (`rev 6`, `revoked`) → `session.restore` (`blocked_authorization_revoked`, `allow_side_effects: false`). |
| `tests/fixtures/sessions/session-pressure-01.json` | Workload de pressão progressiva do `benchmark run` (`L0–L3`, `claude-sonnet-4`, `lacuna_ratio: 0.3`). |
| `tests/fixtures/contracts/valid/themis.task-authorization.v3.valid.json` | Autorização base válida (`auth-20261222-01`, `task_revision_digest: sha256:ccc...`). |
| `tests/fixtures/contracts/valid/aether.metric-event.v1.valid.json` | Exemplo canônico com `cache_write: "UNKNOWN"` e `restore_count: 0`. |
| `tests/fixtures/contracts/invalid/aether.metric-event.v1.bad-unknown.invalid.json` | Regressão de rejeição de string inválida distinta de `"UNKNOWN"`. |
| `tests/fixtures/outputs/{pytest-fail,tsc-fail,git-diff}.log` | Stress de redução `Snip`/`RTK`, dedup `SHA-256` e métricas líquidas no `aether benchmark run --json`. |

---

## Assumptions

| ID | Assumption | If Wrong, Impact | Validated? |
| :--- | :--- | :--- | :--- |
| **A-401** | `aether.MetricEvent/v1` (`additionalProperties: false`) permanece congelado; métricas estendidas (`ntfs_retry_count`, `dedup_hit_rate`, `memory_*`, atributos OTel) vivem em `aether.BenchmarkReport/v1` ou envelope separado de telemetria | Quebraria `tests/conformance/` e contratos R0 existentes | `[x]` (lido [aether.metric-event.v1.schema.json](../../../contracts/aether.metric-event.v1.schema.json)) |
| **A-402** | `StatementSync.prototype.close` não existe e `fs.constants.O_NOFOLLOW` é `undefined` em Node `v24.19.0` no Windows 11 | Erro de runtime ou bypass de validação de symlink no Windows | `[x]` (documentado no R2 `SHIPPED_2026-12-23.md`) |
| **A-403** | Append NDJSON local com `openSync(..., 'a')` / `writeSync` + `fsyncSync` e deduplicação por `event_id` no SQLite `STRICT` atende atomicidade e durabilidade suficientes para CLI single-user local-first | Em concorrência multi-processo intensa, exigiria lock/tx dedicada para evitar interleaving ou linha parcial após crash | `[ ]` (validar estratégia exata de append/lock/fsync via **Context7 MCP** no `/design`) |
| **A-404** | Os segredos sintéticos nos testes podem ser gerados via concatenação dinâmica sem quebrar `detect-private-key` nem `scripts/check-secrets.mjs` | Bloqueio de commit pelos hooks `pre-commit` | `[x]` (verificado [check-secrets.mjs](../../../scripts/check-secrets.mjs)) |
| **A-405** | O fechamento do Round 4 (`PASS >= 90`) não depende de `R3` (`CTX`), `R5` (adapters reais), `D2` (LLM), daemon ou `graph.db` | Bloquearia indevidamente o fechamento do MVP F1-A | `[x]` (confirmado em `ROUND_CONTROL.md` e `BRAINSTORM_AETHER_CLI.md`) |

---

## Clarity Score Breakdown

| Element | Score (0-3) | Notes |
| :--- | :---: | :--- |
| **Problem** | `3/3` | Articulação objetiva do gap pós-R2 que impede o fechamento do MVP F1-A (`AE-07` continuidade segura sem reexecutar side effects; `AE-08` telemetria auditável sem segredos vazados nem `0` fabricado e benchmark reproduzível) |
| **Users** | `3/3` | Três personas concretas (operador/harness, auditor de segurança/operações, decisores Go/No-Go F1-A/Onda 2) com dores verificáveis |
| **Goals** | `3/3` | MoSCoW completo cobrindo `checkpoint`/`restore`, revalidação `themis.TaskAuthorization/v3`, `aether.MetricEvent/v1` NDJSON/OTel-alinhado deduplicado, *redaction* alinhada a `check-secrets.mjs`, `"UNKNOWN"` explícito, `benchmark run --json`, 3 subcomandos CLI e `6/12` `BL-R2-*` |
| **Success** | `3/3` | Critérios objetivos e verificáveis, incluindo os 4 testes negativos obrigatórios (`AT-402`, `AT-404`, `AT-409`, `AT-410`), conformidade Ajv `additionalProperties: false`, cold start `< 500ms`, `62/62` não-regressão e gate `>= 90` |
| **Scope** | `3/3` | Fronteiras explícitas: `6` itens `BL-R2-*` dentro e `6` claramente deferidos para R3, exclusão de `R3`/`R5`/`D2`/`graph.db`/daemon/OTLP remoto, congelamento dos 9 schemas R0, PowerShell 5.1, Node `v24.19.0` e construção dinâmica de segredos sintéticos |
| **Total** | **`15/15`** | **HIGH — pronto para `/design`** |

**Minimum to proceed: 12/15** (meta solicitada: `>= 14/15` — atendida com `15/15`)

---

## Open Questions

None - ready for Design.

*(Decisões detalhadas de implementação — mapeamento exato de exit code unificado `BL-R2-09` (`2` vs `6` vs `3`), semântica precisa entre `exit 3` (`revision_mismatch`/`authorization_*`) vs `exit 4` (`expected_revision` CAS), schema aditivo exato de `aether.BenchmarkReport/v1` e atributos OTel fora de `MetricEvent/v1`, estratégia de append/fsync/rollback caso escrita NDJSON falhe após registro em `telemetry_events_seen`, e estrutura de `src/cli/shared.ts` — serão fechadas com consulta ao **Context7 MCP** na Fase 2 `/design`.)*

---

## Revision History

| Version | Date | Author | Changes |
| :--- | :--- | :--- | :--- |
| `1.0` | `2026-12-23` | `define-agent` | Especificação inicial do Round 4 (`R4-CONTINUITY-TELEMETRY`, `AE-07`/`AE-08`, fechamento formal da Onda 1 / MVP F1-A, 100% `D3`), derivada de `ROUND_CONTROL.md`, `BRAINSTORM_AETHER_CLI.md`, `SHIPPED_2026-12-23.md` (`BL-R2-*` 12/12 contabilizados), `contracts/aether.metric-event.v1.schema.json`, `contracts/external/themis.task-authorization.v3.schema.json`, `src/contracts/exit-codes.ts` e `scripts/check-secrets.mjs` no baseline `61ec81a` (`v0.3.0-r2`). Clarity Score `15/15`. |

---

## Next Step

**Ready for:** `/design .agents/sdd/features/DEFINE_R4_CONTINUITY_TELEMETRY.md` (incluindo validação via **Context7 MCP** e preparação do fechamento formal do **MVP F1-A**).
