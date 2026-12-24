# Capability Matrix — Lifecycle Hosts & Observabilidade (`Seção 8`)

> Matriz dos quatro hosts do `R5-HARNESS-ADAPTERS`, por **versão exata instalada** em Windows 11, verificada por captura nativa e pelo E2E de cada adapter em `2026-12-24` ([`ADR-006`](ADR-006-host-adapters-and-lifecycle-hooks.md)). OpenCode V2 segue diferido e não verificado. Linux, macOS, modo interativo e IDEs não têm prova.

| Host | Versão provada | Fixtures de formato | Captura da versão provada |
| :--- | :--- | :--- | :--- |
| Claude Code | `2.1.358` | `2.1.358` | `tests/fixtures/hosts/claude/2.1.358/CAPTURE.md` |
| Codex CLI | `0.172.0` | `0.172.0` | `tests/fixtures/hosts/codex/0.172.0/CAPTURE.md` |
| GitHub Copilot CLI | `1.0.129` | `1.0.129` | `tests/fixtures/hosts/copilot/1.0.129/CAPTURE.md` |
| Antigravity (`agy`) | `1.6.4` | `1.6.4` | `tests/fixtures/hosts/antigravity/1.6.4/CAPTURE.md` |

O `agy` atualizou-se sozinho de `1.5.32` para `1.6.4` durante o round. O adapter só foi executado na `1.6.4`, e o E2E grava o `stdin` bruto dessa versão. As chaves dos payloads são as mesmas da `1.5.32`; as respostas (`*.stdout.json`) da `1.6.4` foram reconstruídas do efeito que o host registrou. `read_file` só tem captura da `1.5.32`.

Outra versão: `aether host status` marca como não verificada e rebaixa `INJ`/`TRF` para `OBS`, sem bloqueio.

---

## 1. Taxonomia

| Classe | Significado | Pode ser anunciado como enforcement? |
| :---: | :--- | :---: |
| **`OBS`** | O hook dispara e o Aether só observa ou grava | Não |
| **`INJ`** | Texto entregue pelo hook chegou ao modelo | Parcial (aditivo) |
| **`TRF`** | O modelo recebeu o resultado trocado | Sim, só na ferramenta provada |
| **`TRF(block)`** | A ferramenta não executou por decisão do hook | Sim, só na versão provada |
| **`N/D`** | Sem evento ou sem prova | Não |

**Tipo de prova:** `[M]` modelo real; `[S]` host real com provedor stub local (sem modelo); `[H]` host real sem modelo; `[D]` só documentação (nunca sustenta `INJ`/`TRF`).

`cache_read` e `cache_write` permanecem **`"UNKNOWN"`** nas saídas do Aether. O Codex expõe `token_usage` em `PostModelRequest`, mas o R5 não o consome.

---

## 2. Matriz (o que o Aether anuncia no R5)

Caminhos de fixture relativos a `tests/fixtures/hosts/`.

| Capacidade | Host | Classe | Prova | Fixture | Ressalva |
| :--- | :--- | :---: | :---: | :--- | :--- |
| `session.start` | Claude Code | **`INJ`** | `[M]` | `claude/2.1.358/SessionStart.startup.stdout.json` | `startup`, `resume`, `compact` |
| `session.start` | Codex | **`INJ`** | `[M]` | `codex/0.172.0/SessionStart.stdout.json` | `startup`, `compact`; `resume` não testado |
| `session.start` | Copilot | **`INJ`** | `[M]` | `copilot/1.0.129/sessionStart.stdout.json` | Pode rodar depois de `userPromptSubmitted` |
| `session.start` | Antigravity | **`INJ`** | `[M]` | `antigravity/1.6.4/SessionStart.stdout.json` | Só conversa nova; a retomada é coberta por `pre.prompt` |
| `pre.prompt` | Claude Code | **`INJ`** | `[M]` | `claude/2.1.358/UserPromptSubmit.stdout.json` | Limite de 10 000 caracteres `[D]` |
| `pre.prompt` | Codex | **`INJ`** | `[M]` | `codex/0.172.0/UserPromptSubmit.stdout.json` | Limite de 2 500 tokens `[D]` |
| `pre.prompt` | Copilot | **`INJ`** | `[M]` | `copilot/1.0.129/userPromptSubmitted.stdout.json` | Contradiz a documentação web |
| `pre.prompt` | Antigravity | **`INJ`** | `[M]` | `antigravity/1.6.4/PreInvocation.stdout.json` | `PreInvocation` com `invocationNum == 0` |
| `pre.tool (observação)` | Claude Code | **`OBS`** | `[M]` | `claude/2.1.358/PreToolUse.Bash.stdin.json` | — |
| `pre.tool (observação)` | Codex | **`OBS`** | `[M]` | `codex/0.172.0/PreToolUse.stdin.json` | — |
| `pre.tool (observação)` | Copilot | **`OBS`** | `[M]` | `copilot/1.0.129/preToolUse.stdin.json` | Exit diferente de 0 nega a ferramenta |
| `pre.tool (observação)` | Antigravity | **`OBS`** | `[M]` | `antigravity/1.6.4/PreToolUse.stdin.json` | Só instalado com `--enforce`. `{}` mantém a checagem de permissão do host (provado em sessão `strict` com regra `ask`) |
| `pre.tool (bloqueio)` | Claude Code | **`TRF(block)`** | `[M]` | `claude/2.1.358/PreToolUse.Bash.stdout.json` | Vale com `--allowedTools` |
| `pre.tool (bloqueio)` | Codex | **`TRF(block)`** | `[M]` | `codex/0.172.0/PreToolUse.stdout.json` | Sempre por JSON; exit 2 se perde no PowerShell |
| `pre.tool (bloqueio)` | Copilot | **`TRF(block)`** | `[M]` | `copilot/1.0.129/preToolUse.stdout.json` | Timeout permite |
| `pre.tool (bloqueio)` | Antigravity | **`TRF(block)`** | `[M]` | `antigravity/1.6.4/PreToolUse.stdout.json` | Vale com `--dangerously-skip-permissions`; timeout permite |
| `post.tool (troca de saída)` | Claude Code | **`TRF`** | `[M]` | `claude/2.1.358/PostToolUse.Bash.stdout.json` | `Bash` e `Read` (`claude/2.1.358/PostToolUse.Read.stdout.json`); string é ignorada |
| `post.tool (ponteiro)` | Codex | **`INJ`** | `[M]` | `codex/0.172.0/PostToolUse.additionalContext.stdout.json` | Host permite troca por `block` (`codex/0.172.0/PostToolUse.stdout.json`), mas o Aether não usa: aparece como falha. `original_complete=false` em saída longa |
| `post.tool (troca de saída)` | Copilot | **`TRF`** | `[M]` | `copilot/1.0.129/postToolUse.stdout.json` | Só `powershell` com sucesso e saída que o host ainda entrega inteira (16 a 20 KiB). Acima disso o host já entrega um aviso de cerca de 1 KB; o Aether guarda o original e só soma o ponteiro, sem economia |
| `post.tool (troca de saída)` | Antigravity | **`TRF`** | `[M]` | `antigravity/1.6.4/PostToolUse.truncated.stdout.json` | Só `run_command` síncrono; `output.txt` permanece |
| `post.tool (outras ferramentas)` | Claude Code | **`OBS`** | `[M]` | `claude/2.1.358/PostToolUse.Read.stdin.json` | Ponteiro por `additionalContext` é só `[D]`, não anunciado |
| `post.tool (outras ferramentas)` | Copilot | **`INJ`** | `[S]` | `copilot/1.0.129/postToolUse.additionalContext.stdout.json` | Cortado perto de 10 KB |
| `post.tool (outras ferramentas)` | Antigravity | **`OBS`** | `[M]` | `antigravity/1.5.32/PostToolUse.read_file.stdin.json` | Ponteiro adiado ao próximo `pre.prompt`; nada é injetado no meio do turno |
| `compaction` | Claude Code | **`OBS`** | `[M]` | `claude/2.1.358/PreCompact.stdin.json` | `manual`; `auto` não testado |
| `compaction` | Codex | **`OBS`** | `[M]` | `codex/0.172.0/PreCompact.stdin.json` | `auto`; `manual` não testado |
| `compaction` | Copilot | **`OBS`** | `[S]` | `copilot/1.0.129/preCompact.stdin.json` | `auto` e `manual` |
| `compaction` | Antigravity | **`N/D`** | `[M]` | — | Compacta sem evento; o contexto injetado sai do histórico e só volta no próximo prompt, se o marcador do transcript for achado (heurística não provada) |
| `reinjeção após compactação` | Claude Code | **`INJ`** | `[M]` | `claude/2.1.358/SessionStart.compact.stdout.json` | No mesmo ponto |
| `reinjeção após compactação` | Codex | **`INJ`** | `[M]` | `codex/0.172.0/SessionStart.compact.stdout.json` | No mesmo ponto |
| `reinjeção após compactação` | Copilot | **`INJ`** | `[S]` | `copilot/1.0.129/userPromptSubmitted.stdout.json` | No próximo prompt, não no mesmo turno. Só com provedor stub, nunca com modelo |
| `reinjeção após compactação` | Antigravity | **`N/D`** | — | — | Heurística pelo transcript, sem prova nativa; só no próximo `PreInvocation(0)`, nunca no meio do turno |
| `pre.model` | Claude Code | **`N/D`** | — | — | Só existe `PreModelSwitch` |
| `pre.model` | Codex | **`OBS`** | `[M]` | `codex/0.172.0/PreModelRequest.stdin.json` | — |
| `pre.model` | Copilot | **`N/D`** | — | — | Sem evento no schema do pacote |
| `pre.model` | Antigravity | **`OBS`** | `[M]` | `antigravity/1.6.4/PreInvocation.follow-up.stdin.json` | `PreInvocation` com `invocationNum > 0`; só observa: nota e reinjeção pendentes esperam o próximo `pre.prompt` ou `session.start` |
| `system prompt / prefixo` | Todos | **`N/D`** | — | — | Nenhum host permite reescrever |
| `tool_schemas` | Todos | **`N/D`** | — | — | Sem controle |
| `Stop / SessionEnd` | Todos | **`OBS`** | `[M]` | — | Fora do R5 (sem evento no `HookEnvelope/v1`) |

## 3. Saída extensa: o que o hook recebe

| Host | Corte antes do hook | Original recuperável | Prova de 25k+ tokens com SHA-256 idêntico |
| :--- | :--- | :--- | :--- |
| Claude Code | `stdout` em 30 000 caracteres | `persistedOutputPath` | Possível |
| Codex | ~10 k tokens (40 110 de 150 045 bytes) | Não | **Rebaixada**: só o que o hook recebeu |
| Copilot | acima de 20 480 bytes | arquivo em `%TEMP%`, só durante o hook | Possível |
| Antigravity | prévia de ~10 KB | `output.txt` do passo | Possível |

No Copilot a versão em execução é lida no diretório do pacote apontado por `COPILOT_CLI_RESOLVED_DIST_DIR`. `COPILOT_CLI_BINARY_VERSION` é a do executável lançador (`1.0.117` numa sessão `1.0.129`).

## 4. Configuração e confiança

| Host | Arquivo de projeto | Usuário | Confiança |
| :--- | :--- | :--- | :--- |
| Claude Code | `.claude/settings.local.json` (só no diretório onde a sessão começa) | `~/.claude/settings.json` | Diálogo de pasta no modo interativo; `status` = `UNKNOWN` |
| Codex | `.codex/hooks.json` (chave de topo desconhecida descarta o arquivo) | `$CODEX_HOME/hooks.json` | Projeto e hash por hook; detectável por `app-server hooks/list` |
| Copilot | `.github/hooks/aether.json` (também lê `.claude/settings*.json`) | `$COPILOT_HOME/hooks/*.json` | `trustedFolders`; `status` = `UNKNOWN` |
| Antigravity | `.agents/hooks.json` | `~/.gemini/config/hooks.json` | Hooks de workspace rodaram sem flag em headless; interativo não testado |

## 5. Impacto na estabilidade de prefixo (`GAP-04`)

Nos quatro hosts o Aether controla só a própria projeção (`Internal Prefix Stability`). `Materialized Prefix Stability` não é garantida (Codex: parcial, apenas observação de requisições). `Provider Cache Effectiveness` é `UNKNOWN`.

## 6. Fontes

Captura nativa (acima), E2E de cada adapter (`scripts/e2e/<host>.mjs`, resultados no `BUILD_REPORT` do R5) e as fontes listadas no `ADR-006`. O Context7 MCP não estava disponível.

A coerência entre esta matriz, as capacidades declaradas pelos adapters, `provenVersions` e as fixtures é verificada por `tests/unit/host-matrix.test.ts`.
