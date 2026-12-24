# Captura nativa: Codex CLI 0.172.0

- Data: 2026-12-24. SO: Windows 11. Versão: `codex-cli 0.172.0`. Modelo: `gpt-5.6-luna` (effort `low`, `tool_mode: code_mode_only`).
- **Chamadas headless ao modelo: 3 de 3.** Sondas `--version`, `--help`, `features list`, `debug models`, `sandbox` e `app-server hooks/list` não chamam modelo.
- Fonte: **OBS** = observado aqui; **DOC** = <https://learn.chatgpt.com/docs/hooks> ou código em `openai/codex` tag `rust-v0.172.0`, não testado.

## Comando das chamadas

Projeto Git em `mkdtemp` fora do repositório, caminho com espaço (`C:\work\project dir` nas fixtures). `CLAUDE*` removidas do ambiente; stdin vazio.

```text
codex exec --json --ephemeral --ignore-user-config --disable plugins -m gpt-5.6-luna -s workspace-write -C <proj>
  -c model_reasoning_effort="low" -c windows.sandbox="unelevated"
  -c 'projects={"<proj>"={trust_level="trusted"}}' --dangerously-bypass-hook-trust "<prompt>"
  [chamada 3: -c model_auto_compact_token_limit=18000]
```

| Chamada | Cobriu | Observação |
| :-- | :-- | :-- |
| 1 (60 s) | session.start, pre.prompt, deny, exit 1, exit 2, chave desconhecida, JSON inválido, timeout | O sandbox não conseguiu iniciar o `pwsh.exe` da Microsoft Store (`CreateProcessAsUserW failed: 5`): nenhuma ferramenta executou e `PostToolUse` não disparou |
| 2 (54 s) | post.tool (block, continue:false, additionalContext, updatedToolOutput, 150 KB, saída 3, apply_patch), exit 2 propagado | `WindowsApps` retirado do `PATH` (shell passa a ser PowerShell 5.1) |
| 3 (43 s) | compactação automática | mesmo `PATH` da chamada 2 |

## Configuração

Projeto: `<raiz>/.codex/hooks.json`. Usuário: `$CODEX_HOME/hooks.json` (padrão `~/.codex/hooks.json`). Também `[hooks]` em `config.toml` (DOC). Sistema: `%ProgramData%\OpenAI\Codex\hooks.json` (DOC).

```json
{ "description": "opcional",
  "hooks": { "PreToolUse": [ { "matcher": "opcional",
    "hooks": [ { "type": "command", "command": "...", "commandWindows": "...", "timeout": 8 } ] } ] } }
```

- OBS: `commandWindows` substitui `command` no Windows (`command` apontava para arquivo inexistente e o hook rodou).
- OBS: `timeout` em segundos; sem o campo, `timeoutSec = 600`. `SessionEnd`/`Interrupt`: máximo 3 (DOC).
- OBS: chave desconhecida **no topo** descarta o arquivo inteiro (`unknown field \`xTop\`, expected \`description\` or \`hooks\``). **O manifesto do Aether não pode pôr metadado próprio no topo.** Chave desconhecida em grupo ou handler foi aceita sem aviso; evento desconhecido não gerou aviso.
- OBS: JSON quebrado gera `warnings` em `hooks/list` e ignora só aquele arquivo.

## Confiança e como detectá-la (OBS, sem modelo)

`codex app-server` (JSON-RPC por stdio): `initialize`, `initialized`, `hooks/list {cwds:[<raiz>]}`. Cada hook traz `key`, `source` (`user`/`project`/...), `sourcePath`, `command`, `enabled`, `currentHash`, `timeoutSec`, `trustStatus` (`untrusted`/`trusted`/`modified`).

- Projeto **não confiável**: os hooks de projeto **somem da lista, sem warning e sem erro**. `host status` deve tratar "arquivo existe e não aparece em `hooks/list`" como "projeto sem confiança".
- Confiança do projeto: `[projects.'<caminho>'] trust_level = "trusted"` (testado com caminho em minúsculas em `CODEX_HOME` falso).
- Confiança do hook: `[hooks.state.'<caminho>\.codex\hooks.json:<evento_snake>:<grupo>:<handler>'] trusted_hash = "sha256:..."`. `enabled = false` desliga.
- O hash muda (status `modified`) ao mudar `timeout`, `commandWindows` ou `statusMessage`.
- A chave contém o caminho absoluto e os índices: mover o projeto ou reordenar grupos exige nova confiança. **Inferência:** o instalador deve acrescentar grupos no fim, e o uninstall pode deslocar índices de hooks adicionados depois.
- Como o usuário concede (DOC, TUI não testada): abrir `codex` no projeto, aceitar a confiança do diretório e revisar em `/hooks`. `codex exec --trust` persiste só a confiança do projeto (help).
- `~/.codex/.hook-trust/`: arquivos de nome com 64 hex e conteúdo `sha256:<64 hex>` (71 bytes). **Inferência** pelas strings do binário: baseline de conteúdo de hooks de plugin, não de hooks de projeto. Não alterados.
- Sem chamar `codex`, ler `config.toml` só indicaria presença das entradas, não se o hash ainda vale; o arquivo pode conter segredos (env de MCP). Preferir `hooks/list`; se falhar, `UNKNOWN`.

## Eventos

| Evento | Efeito tentado | Efeito observado | Evidência | Classe |
| :-- | :-- | :-- | :-- | :-- |
| `SessionStart` (`source=startup`) | `additionalContext` | Modelo repetiu o nonce | chamadas 1-3 | INJ |
| `UserPromptSubmit` | `additionalContext` | Modelo repetiu o nonce | chamadas 1-3 | INJ |
| `PreToolUse` | `permissionDecision: "deny"` | `Command blocked by PreToolUse hook: <motivo>`; comando nem iniciou | chamada 1 | OBS + bloqueio |
| `PreToolUse` | exit 2 + stderr | Bloqueia **só se o 2 chegar ao host** (ver Windows) | 1 (falhou) e 2 (bloqueou) | - |
| `PreToolUse` | exit 1; JSON inválido; JSON com chave extra; timeout | Não bloqueia (a execução foi tentada). Sem aviso em `--json` nem stderr | chamada 1 | fail-open |
| `PostToolUse` | `decision: "block"` + `reason` | Modelo recebeu só o `reason` (como `Script failed / Script error:`), não o original. O `--json` do CLI ainda mostra o original | chamada 2 | TRF (com ressalvas) |
| `PostToolUse` | `continue: false` + `stopReason` | **Sem efeito**: modelo recebeu o original | chamada 2 | - |
| `PostToolUse` | `updatedToolOutput` | Sem efeito: original (campo não existe no Codex) | chamada 2 | - |
| `PostToolUse` | `additionalContext` | Modelo repetiu o nonce, mantendo o original | chamada 2 | INJ |
| `PreCompact` / `PostCompact` | observar | Disparam em headless, `trigger=auto` | chamada 3 | OBS |
| `SessionStart` (`source=compact`) | `additionalContext` | Dispara após compactar, mesmo `session_id`; modelo repetiu o nonce | chamada 3 | INJ |
| `PreModelRequest` / `PostModelRequest` | observar | Disparam a cada requisição; `kind` = `sampling` ou `foreground_compaction`; o Post traz `token_usage` com cache | 1-3 | OBS |
| `Stop`, `SessionEnd` | observar | Disparam | 1-3 | OBS |
| `PermissionRequest`, `SubagentStart/Stop`, `Interrupt` | - | Não capturados; sem fixture | - | N/D |

`PostModelRequest.token_usage` traz `cached_input_tokens` e `cache_write_input_tokens` (dado oficial do provider para `cache_read`/`cache_write`).

## `post.tool`: payload e truncamento

- `tool_response` é uma **string**, sem código de saída para `Bash` (comando com exit 3 chegou como `""`). Em `apply_patch`, o texto traz `Exit code: 0`.
- **O host trunca antes do hook.** `node tool.js big` produziu 150 045 bytes (1 502 linhas); o hook recebeu `tool_response` de 40 110 bytes, com `Warning: truncated output (original token count: 37511)` e `…27511 tokens truncated…` no meio (SHA-256 `4db2c7b5032ffd378d295d0c172c720f0622001fbc803b415c551a5b74b8fa9b`). stdin inteiro: 40 934 bytes, SHA-256 `09e93d3564c4a20440a598aa627bf70ba5a9bd19b561a65f7ebb55e5318a959d` (não versionado).
- Consequência: **restaurar saída de 25k+ tokens com SHA-256 idêntico não é possível por este hook** com o limite padrão (~10k tokens). O limite é pedido pelo modelo por chamada; outros valores não foram testados.
- `decision: "block"` faz a ferramenta aninhada do code mode rejeitar (DOC): o resto do mesmo script do modelo não roda.

## Identificadores

`session_id` (UUID, igual ao `thread_id` do `--json` e estável através da compactação), `turn_id` por turno, `tool_use_id` (`exec-<uuid>`, igual em Pre e Post), `request_id` em Pre/PostModelRequest. `SessionStart`/`SessionEnd` não têm `turn_id` nem id de evento: a chave de dedup precisa ser composta. `transcript_path` veio `null` (`--ephemeral`). `permission_mode` veio `bypassPermissions` no `exec`.

## Windows

- O hook **não roda em `cmd.exe`** aqui: o processo pai observado foi `pwsh.exe -NoProfile -Command "<comando>"` (chamada 1) e `powershell.exe -NoProfile -Command "<comando>"` (2 e 3), ou seja, o shell da sessão. O código em `command_runner.rs` descreve `cmd.exe /C` só como fallback.
- **PowerShell `-Command` transforma exit 2 em 1**, e o Codex então não bloqueia. Só bloqueou com `; exit $LASTEXITCODE` no fim. Para o Aether: bloquear sempre por JSON.
- `node "C:\...\com espaço\hook.js" Evento` funcionou em pwsh 7 e 5.1. Um executável entre aspas como primeiro token exigiria `&` no PowerShell (inferência da sintaxe, não testado), e a mesma linha quebraria em `cmd.exe`. Preferir `node "<script>"` ou um nome no `PATH` sem aspas.
- cwd do hook = cwd da sessão (DOC: não é necessariamente a raiz). Nenhuma variável `CODEX*`, `OPENAI*`, `PLUGIN*` ou `*PROJECT*` foi vista no hook; `PWD`/`SHELL` presentes provavelmente vêm do Git Bash que lançou o teste. Obter a raiz pelo `cwd` do payload ou fixá-la no comando instalado. Em `hooks/list`, um subdiretório do projeto ainda enxerga `.codex/hooks.json` da raiz.
- Sandbox: o `pwsh` da Store (`WindowsApps`) falha no sandbox `unelevated`. Isso é do host, não do hook (os hooks rodaram fora do sandbox). O E2E precisa contornar (tirar `WindowsApps` do `PATH`); o sandbox `elevated` não foi testado.

## Isolamento

- Digests dos arquivos globais (`hook-digests.sh`) **idênticos** antes e depois; `config.toml` sem menção ao projeto temporário.
- O `codex` grava estado de runtime em `$CODEX_HOME` (sqlite, logs) em qualquer execução; isso não é evitável sem copiar credenciais.
- `--ignore-user-config` não ignora `~/.codex/hooks.json`; o desta máquina não tinha eventos. Com o bypass, hooks de usuário rodariam sem confiança: o E2E deve checar isso antes.

## Não testado

TUI e fluxo `/hooks`; concessão real de confiança seguida de execução sem bypass (só `hooks/list` reportou `trusted` com estado injetado por `-c` e em home falso); escopo user em chamada real; `matcher`; dois handlers no mesmo evento; `source` = `resume`/`clear`/`fork`; compactação manual; `continue:false` em compactação; bloqueio de `UserPromptSubmit`; spill de `additionalContext` acima de 2 500 tokens; `PostToolUse` com `continue:false` fora de code mode.
