# Capability Matrix — Lifecycle Hosts & Observabilidade (`Seção 8`)

> Matriz oficial de capacidades de hooks e controle de contexto dos hosts alvo do ecossistema Olimpo (`R5-HARNESS-ADAPTERS`) mais `OpenCode V2` como referência arquitetural (diferido). Verificada contra fontes primárias oficiais em `2026-12-23`.

---

## 1. Taxonomia de Garantias e Regra de Honestidade

| Código | Significado | Pode ser anunciado como enforcement de segurança/KV Cache pelo Aether? |
| :---: | :--- | :---: |
| **`OBS`** | **Observação** (read-only / logging / telemetria local) | **Não** — apenas auditoria |
| **`INJ`** | **Injeção** (`additionalContext` / mensagem suplementar sem substituir prefixo base) | **Parcial** — adiciona orientação, não remove/reescreve base |
| **`TRF`** | **Transformação / Bloqueio** (rewrite de argumentos/resultado ou bloqueio de execução) | **Sim** (somente para o evento exato comprovado na versão instalada) |
| **`N/D`** | **Não documentado / Não suportado oficialmente** | **Não** |
| **`UNK`** | **Desconhecido (`"UNKNOWN"`)** — não observável em hooks locais sem runtime/API do provider (`R5`) | **Não** — emitir literalmente `"UNKNOWN"` |

> [!IMPORTANT]
> **Política `"UNKNOWN"` (`D3`):** `cache_read` e `cache_write` permanecem obrigatoriamente como literal **`"UNKNOWN"`** em todas as saídas da `R4.1`. Nenhum hook marcado como `OBS`, `N/D` ou `UNK` pode ser apresentado como garantia de imposição (`TRF`) ou economia medida de KV Cache. A verificação por versão exata de host instalado pertence ao `R5-HARNESS-ADAPTERS` (`ADR-006`).

---

## 2. Matriz de Capacidades (`11` Capacidades × `5` Hosts)

| # | Capacidade Lógica Aether | GitHub Copilot (CLI / SDK / VS Code) | Claude Code (Hooks) | OpenAI Codex CLI (`hooks.json`) | Google Antigravity (`hooks.json`) | OpenCode V2 (Referência — diferido) |
| :---: | :--- | :--- | :--- | :--- | :--- | :--- |
| **1** | **`session.start`** | **`OBS + INJ`** (`sessionStart`; múltiplos hooks concatenam `additionalContext` separados por `\n\n`, limite 10 MiB) | **`OBS + INJ`** (`SessionStart`: eventos `startup`/`resume`/`clear`/`compact`/`fork`) | **`OBS`** (`SessionStart`) | **`N/D`** (sem evento `SessionStart` documentado; ciclo inicia em `PreInvocation`) | **`OBS + INJ`** (`Plugin.define` → `setup(ctx)`) |
| **2** | **`pre.prompt`** (`userPromptSubmit`) | **`OBS + TRF(block)`** (`userPromptSubmitted`) | **`OBS + INJ`** (`UserPromptSubmit`) | **`OBS + TRF(block)`** (`UserPromptSubmit`) | **`OBS + INJ`** (`PreInvocation`, array plano de handlers) | **`OBS + INJ/TRF`** (plugin `ctx`) |
| **3** | **`pre.tool`** | **`OBS + TRF(block/args)`** (`preToolUse`) | **`OBS + TRF(block)`** (`PreToolUse`, bloqueio por exit code `2` / decisão) | **`OBS + TRF(block)`** (`PreToolUse`) | **`OBS + TRF(allow/deny/args)`** (`PreToolUse` com `matcher` obrigatório; resposta vazia pode negar) | **`OBS + TRF`** (`ctx.tool.hook("execute.before", ...)`) |
| **4** | **`post.tool`** | **`OBS + INJ + TRF`** (`postToolUse`: `modifiedResult` com `resultType: "success"` + `additionalContext` + `suppressOutput`) | **`OBS + INJ`** (`PostToolUse`) | **`OBS + TRF`** (`PostToolUse`, rewrite) | **`OBS`** (`PostToolUse` com `matcher` obrigatório) | **`OBS + TRF`** (`execute.after`) |
| **5** | **`pre.model`** (payload final) | **`N/D`** (montagem final controlada pelo runtime Copilot) | **`N/D`** (não expõe payload bruto final pré-API) | **`OBS`** (`PreModelRequest`) | **`N/D`** (apenas `PreInvocation` no início do turno) | **`OBS + TRF`** (server/HTTP plugin hooks) |
| **6** | **`pre.compact` / compactação** | **`N/D`** | **`OBS`** (`PreCompact`: permite snapshot/backup externo, sem cancelar/reescrever resumo interno) | **`OBS`** (`PreCompact` / `PostCompact`) | **`N/D`** | **`OBS + TRF`** (plugin V2) |
| **7** | **Reescrita de `system prompt` / prefixo** | **`N/D`** (somente `additionalContext` aditivo) | **`N/D`** (somente injeção adicional, sem substituir base) | **`N/D`** | **`N/D`** | **`TRF`** (plugin server transforma mensagens/agentes) |
| **8** | **Inspeção / controle de `tool_schemas`** | **`N/D`** | **`N/D`** | **`N/D`** | **`N/D`** | **`TRF`** (registro/transformação de tools no `setup`) |
| **9** | **Detecção de `cache_read` / `cache_write`** | **`UNK`** (não exposto em hooks locais) | **`UNK`** (não exposto em hooks; API Messages expõe apenas em `usage` remoto) | **`UNK`** (API Responses/Dashboard expõe; hook local `N/D`) | **`UNK`** | **`UNK`** (depende do provider upstream) |
| **10** | **Interrupção / `Stop` / `Interrupt`** | **`N/D`** (via SDK fora de hooks declarativos) | **`OBS`** (`Stop` hook) | **`OBS`** (`Stop`, `Interrupt`, `SessionEnd`) | **`OBS`** (`PostInvocation`, `Stop`) | **`OBS`** (lifecycle/cleanup) |
| **11** | **Escopo / Matcher / Config declarativa** | `.github/hooks/*.json` + Copilot SDK | `~/.claude/settings.json` / `.claude/settings.json` (matcher) | `/etc/codex`, `~/.codex/hooks.json`, `.codex/hooks.json` | `.agents/hooks.json`, `~/.gemini/config/hooks.json`, plugin `hooks.json` (`matcher` em `PreToolUse`/`PostToolUse`) | `opencode.json(c)` + `.opencode/plugins/` |

---

## 3. Impacto Direto na Arquitetura de Estabilidade (`GAP-04`)

| Host | Consegue controlar `Internal Prefix Stability` (Aether)? | Consegue garantir `Materialized Prefix Stability` sem drift? | Consegue medir `Provider Cache Effectiveness` localmente? |
| :--- | :---: | :---: | :---: |
| **GitHub Copilot** | Sim (via Aether CLI) | **Não** (host não expõe `pre.model`, `system prompt` nem `tool_schemas`) | **`UNKNOWN`** |
| **Claude Code** | Sim (via Aether CLI) | **Não** (sem `pre.model`, sem controle de `system prompt`/`tool_schemas`, compactação apenas `OBS`) | **`UNKNOWN`** |
| **OpenAI Codex CLI** | Sim (via Aether CLI) | **Parcial (`OBS`)** (`PreModelRequest` apenas observa; sem reescrita de `system prompt`/`tool_schemas`) | **`UNKNOWN`** |
| **Google Antigravity** | Sim (via Aether CLI) | **Não** (sem `pre.model`, sem controle de `system prompt`/`tool_schemas`) | **`UNKNOWN`** |
| **OpenCode V2 (Ref.)** | Sim (via Aether CLI) | **Parcial/Alto (`TRF`)** (plugin server `ctx` intercepta tools/mensagens; requer validação runtime) | **`UNKNOWN`** |

---

## 4. Fontes Primárias Oficiais (Consultadas em `2026-12-23`)

| Host | Fonte Primária Oficial | Notas de Verificação |
| :--- | :--- | :--- |
| **GitHub Copilot** | GitHub Docs — Copilot Hooks (`https://docs.github.com/en/copilot`) | Confirmados `sessionStart` (`additionalContext` até 10 MiB, `\n\n`), `userPromptSubmitted`, `preToolUse`, `postToolUse` (`modifiedResult` com `resultType: "success"`, `additionalContext`, `suppressOutput`). |
| **Claude Code** | Anthropic / Claude Docs — Hooks Reference (`https://docs.claude.com`, `https://docs.anthropic.com`) | Confirmados `SessionStart`, `UserPromptSubmit`, `PreToolUse` (bloqueio), `PostToolUse`, `PreCompact` (observação/snapshot pré-compactação automática), `Stop` e API `POST /v1/messages/count_tokens`. |
| **OpenAI Codex CLI** | OpenAI Developers / Platform Docs — Codex Hooks & Prompt Caching (`https://developers.openai.com`, `https://platform.openai.com`) | Confirmados escopo `hooks.json` (sistema, usuário e `.codex/hooks.json` em projetos confiáveis), Prompt Caching automático (prefixos >= 1.024 tokens) e Compaction API. |
| **Google Antigravity** | Google Antigravity Docs — Hooks (`https://antigravity.google`) | Confirmados `.agents/hooks.json`, `~/.gemini/config/hooks.json`, `PreInvocation` (array plano), `PreToolUse` / `PostToolUse` (matcher obrigatório; `stdin` JSON + `stdout` decisão), `PostInvocation` e `Stop`. |
| **OpenCode V2** | OpenCode Docs — Plugins V2 (`https://opencode.ai`) | Confirmados `@opencode/plugin`, `Plugin.define({ id, async setup(ctx) })` e `ctx.tool.hook("execute.before", async (input, output) => ...)`. Mantido fora do escopo inicial `R5` (diferido). |

---

## 5. Critérios para o `R5-HARNESS-ADAPTERS` (`ADR-006`)

1. Capturar a **versão exata** do host instalado e executar smoke real contra cada linha marcada `INJ`/`TRF`.
2. Rebaixar automaticamente qualquer capacidade não confirmada na versão instalada para `OBS` ou `N/D` (fail-honest).
3. Emitir `cache_read`/`cache_write` numéricos **somente** quando o provider retornar usage oficial verificável; caso contrário, manter `"UNKNOWN"`.
4. Preservar configurações alheias de host com instalação, diff e rollback idempotentes.
