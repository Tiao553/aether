# Captura nativa: GitHub Copilot CLI 1.0.129

- Data: 2026-12-24. Windows 11, Node 24.19.0, PowerShell 7 (`pwsh`), Git Bash.
- Binário: instalação WinGet de `copilot.exe`, que carrega o pacote 1.0.129 de `%LOCALAPPDATA%\copilot\pkg`.
- Isolamento: `COPILOT_HOME` temporário (o hook global do usuário e `settings.json` do usuário não são lidos), projeto Git temporário fora do repositório, caminho com espaços, `--trust-folder`. Variáveis `CLAUDECODE`, `CLAUDE_CODE_*`, `COPILOT_*`, `GH_TOKEN` e `GITHUB_TOKEN` removidas do filho.
- Digests dos arquivos globais de hooks e configuração (`hook-digests.sh`): idênticos antes e depois.

## Dois tipos de prova

| Tipo | O que é | Quantidade |
| :--- | :--- | :--- |
| **Modelo real** (`[R]`) | `copilot -p` contra o serviço do GitHub Copilot | 3 tentativas, 1 com sucesso (limite atingido) |
| **Host real, provedor local** (`[L]`) | O mesmo binário com `COPILOT_OFFLINE=true` e `COPILOT_PROVIDER_BASE_URL` apontando para um stub HTTP local que devolve chamadas de ferramenta roteirizadas. Nenhum modelo é chamado. A prova é o corpo da requisição que o host enviou ao provedor | usado para todo o resto |

Tentativas reais: (1) `--model claude-haiku-4.5`: `Model "claude-haiku-4.5" is not available`; (2) `--auto-tier efficiency`: `The efficiency Auto profile is no longer available`; (3) `--model auto`: sucesso, modelo `mai-code-2-flash`, 1 premium request. A autenticação funcionou com `COPILOT_HOME` vazio, sem copiar credencial (o mecanismo usado pelo host não foi verificado).

## Comandos

```text
copilot --version | --help | help hooks|config|environment|permissions|providers-env
copilot -p "<prompt>" --model auto --trust-folder --allow-all-tools --no-ask-user \
  --disable-builtin-mcps --excluded-tools=store_memory,vote_memory --output-format json --log-dir <tmp>   # [R]
copilot -p "<prompt>" --trust-folder --allow-all-tools --no-ask-user --output-format json \
  --log-dir <tmp> --log-level all   # [L], com COPILOT_MODEL=claude-haiku-4.5
copilot -p "/compact" --resume=<sessionId> ...   # [L], com COPILOT_ALLOW_ALL=true
```

`--trust-folder` confia só na sessão nova e não grava nada. Ele é **recusado junto com `--resume`**; nesse caso só `COPILOT_ALLOW_ALL=true` (que também aprova todas as ferramentas) ou `trustedFolders`.

## Capacidades

| Evento | Efeito tentado | Efeito observado | Evidência | Classe |
| :--- | :--- | :--- | :--- | :---: |
| `sessionStart` | `{"additionalContext"}` | Chega ao modelo como mensagem `user` própria. `source`: `new`, `resume` | [R] modelo repetiu o nonce; [L] corpo da requisição | INJ |
| `userPromptSubmitted` | `{"additionalContext"}` | Chega ao modelo, anexado ao prompt em `<system_reminder>`. A documentação web diz que a saída de hook de comando é descartada; a captura contradiz | [R] e [L] | INJ |
| `preToolUse` | `permissionDecision: "deny"` | Ferramenta não executa (arquivo não criado); o modelo recebe `Denied by preToolUse hook: <motivo>` | [R] e [L] | INJ (bloqueia) |
| `preToolUse` | exit 1 | **Nega** (`hook errored`) | [L] | falha fechada |
| `preToolUse` | exit 2 | **Nega** (`hook exited with code 2`), com e sem `exit $LASTEXITCODE` | [L] | falha fechada |
| `preToolUse` | dorme além de `timeoutSec: 4` | Permite (arquivo criado), com aviso no log | [L] | falha aberta |
| `preToolUse` | stdout que não é JSON, exit 0 | Permite | [L] | falha aberta |
| `postToolUse` | `modifiedResult` | O modelo recebe só o texto trocado | [R] e [L] | **TRF** |
| `postToolUse` | `additionalContext` | Anexado ao resultado da ferramenta (`Additional guidance from postToolUse hooks:`) | [L] | INJ |
| `postToolUse` | `additionalContext` de 20 KB | Cortado perto de 10 KB (mensagem final com 10 370 caracteres, sem o marcador do fim) | [L]; documentação diz 10 KB | limite |
| `preCompact` | observar | Dispara em headless com `trigger` `auto` (limiar forçado) e `manual` (`/compact`). Sem saída | [L] | OBS |
| depois da compactação | `sessionStart`? | **Não dispara** de novo na mesma execução | [L] | N/D |
| `agentStop`, `sessionEnd` | observar | Disparam | [R] e [L] | OBS |
| `postToolUseFailure` | observar | Não disparou quando o comando do shell saiu com código 1: veio `postToolUse` com `resultType: "success"` | [L] | não capturado |
| `pre.model` | existe? | Não há evento no enum `HookType` de `schemas/api.schema.json` | documento do pacote | N/D |

### Saída longa (`postToolUse`)

- O host corta **antes** do hook. Até 20 480 bytes em `textResultForLlm` o hook recebe tudo; acima disso recebe um aviso, o caminho de um arquivo em `%TEMP%` e os primeiros 500 caracteres. O `[R]` reporta `large_output_threshold_bytes: 20480`.
- Durante o hook o arquivo existe e contém a saída inteira: 25 000 bytes, SHA-256 `cdd6e68ca19ebbc9afcb2c49eb13c862e046095f65b7b050238b9129917f62ca`; 110 000 bytes, `301da692b5542a4b6aa2d77ec612ff92e84703e894c61924b6e294c384c26cd6` (ambos iguais ao esperado). Depois do fim da sessão o arquivo não existe mais: o adapter precisa copiá-lo dentro do hook.
- `modifiedResult` também substitui um resultado já cortado.
- `view` de arquivo de 148 KB não gera arquivo: devolve `File too large to read at once`.
- O caminho vem em texto livre (`Saved to: <caminho>.txt`), sem campo estruturado. É dado não confiável: a saída de uma ferramenta pode imitar a frase.

### Ordem dos hooks

Em `-p`, `userPromptSubmitted` de repositório **rodou antes** de `sessionStart` de repositório em todas as execuções (o `sessionStart` de escopo de usuário rodou antes dos dois). O `timestamp` do payload de `sessionStart` é o menor. Não assumir que `session.start` executa antes de `pre.prompt`.

## Configuração

Escopo de projeto: `.github/hooks/*.json` (qualquer nome). Também são lidos `.claude/settings.json`, `.claude/settings.local.json` (capturado) e `.github/copilot/settings.json` (documentado, não testado). Escopo de usuário: `$COPILOT_HOME/hooks/*.json` (capturado com home temporário) e chave `hooks` de `settings.json` (documentado). Padrão de `$COPILOT_HOME`: `~/.copilot`.

```json
{ "version": 1, "hooks": {
  "preToolUse": [ { "type": "command", "command": "node \"C:/dir com espaço/hook.cjs\" preToolUse", "timeoutSec": 30 } ]
} }
```

- Forma sem shell nativa do Copilot: `{"type":"command","exec":"node","args":["..."]}`. Argumentos chegam literais (`$env:X`, `%PATH%`, `&`, aspas, espaços).
- `command` + `args` **não** é essa forma: `args` é ignorado.
- Chaves desconhecidas (topo e entrada) e nome de evento desconhecido são tolerados (evento ignorado com log `debug`). JSON inválido ou `version: 2` rejeita só aquele arquivo, com erro no log; os demais carregam.
- O host não remove duplicatas: o mesmo comando em `.claude/settings.json`, `.claude/settings.local.json` e `.github/hooks/` rodou 3 vezes.
- Confiança: sem ela, hooks e settings do repositório são ignorados com aviso em `stderr` (`Skipped repository hooks ... is not trusted`); o hook de usuário continua rodando. A lista fica em `$COPILOT_HOME/config.json` (`trustedFolders`), arquivo não aberto aqui. Detecção sem ler `config.json`: não encontrada nesta captura.

## Windows

- `command` e `powershell` rodam em `pwsh.exe -nop -nol -c <script do host + comando>`. `bash` roda no `bash` do `PATH` (aqui Git Bash).
- cwd do processo: raiz do projeto.
- Env no hook: `COPILOT_PROJECT_DIR`, `CLAUDE_PROJECT_DIR`, `COPILOT_HOOK_DIR` (ausente nos hooks vindos de `.claude/`), `COPILOT_HOOK_DEPTH`, `COPILOT_CLI`, `COPILOT_CLI_BINARY_VERSION`, `COPILOT_CLI_PATH`, `COPILOT_CLI_RESOLVED_DIST_DIR`, além de `COPILOT_HOME` e `COPILOT_MODEL` definidos pelo teste.
- Executável entre aspas sem `&` (`"C:/.../node.exe" script`) falha com código 1. `node "C:/com espaço/x.cjs"` funciona.
- `exec` não resolve `.cmd` pelo `PATH` (`spawn aethershim ENOENT`); com o caminho completo do `.cmd` funciona. Um shim npm (`aether.cmd`) chamado pelo nome precisa de `command`, ou usar `exec: "node"` com o caminho do `.js`.
- `copilot --no-auto-update --version` respondeu **1.0.117** (versão embutida no executável), e sem a flag, 1.0.129. A detecção de versão do adapter depende de como o binário é chamado.
- No Git Bash, `-p "/compact"` é convertido em caminho; usar `MSYS_NO_PATHCONV=1`.
- Timeout padrão: 30 s (documentado, não medido).

## Convivência com Claude Code

Arquivos `.claude/settings.json` e `.claude/settings.local.json` no formato do Claude Code (`matcher` + `hooks[]`) são carregados **os dois**, junto com `.github/hooks/`.

1. **Forma `command` + `args` quebra o Copilot.** Com `"command": "node", "args": [...]`, o Copilot executou `node` sem argumentos; o `node` leu o JSON do stdin como script, saiu com 1 e o `PreToolUse` **negou todas as chamadas** casadas pelo matcher `Bash` (`Denied by preToolUse hook from "repo settings" (hook errored)`). O mesmo aconteceria com qualquer comando que dependa de `args`. Com `command` em string completa, os `args` extras também são ignorados.
2. Forma string (`"command": "node \"<caminho>\" ..."`) funciona.
3. Nome do evento decide o formato: PascalCase recebe `hook_event_name`, `session_id`, `timestamp` (ISO 8601), `cwd`, `tool_use_id`, `tool_name` (`Bash`, `Read`), `tool_input`; camelCase recebe `sessionId`, `timestamp` (ms), `cwd`, `toolCallId`, `toolName`, `toolArgs`. Vale inclusive para PascalCase dentro de `.github/hooks/`.
4. Diferenças em relação ao Claude Code: o resultado vem em `tool_result.{result_type,text_result_for_llm}` (não `tool_response`); `tool_input` mantém os campos do Copilot (`view` usa `path`, não `file_path`).
5. Respostas em hooks PascalCase:

| Resposta | Efeito |
| :--- | :--- |
| `hookSpecificOutput.permissionDecision: "deny"` | nega |
| `hookSpecificOutput.additionalContext` (`SessionStart`, `UserPromptSubmit`, `PostToolUse`) | **ignorado** |
| `hookSpecificOutput.updatedToolOutput` | **ignorado** |
| `additionalContext` no topo | aplicado |
| `modifiedResult` no topo | aplicado |

6. **Mesmo evento:** `session_id` = `sessionId`; `tool_use_id` = `toolCallId`; `timestamp` ISO e em milissegundos representam o mesmo instante; nome do evento mapeia 1:1 (`UserPromptSubmit`/`userPromptSubmitted`, `Stop`/`agentStop`). Chave sugerida: (`session_id`, evento lógico, `tool_use_id` se houver, senão `timestamp` em ms). Eventos sem tool não têm ID de evento.
7. Para o adapter `claude` saber que está sob o Copilot: env `COPILOT_CLI` presente nos hooks de `.claude/`. Limite: um Claude Code aberto de dentro de um shell do Copilot também herdaria a variável (não testado).

## Fixtures

`*.stdin.json` e `*.stdout.json` nesta pasta (formato nativo) e em `claude-format/` (subpasta porque `preToolUse` e `PreToolUse` colidem no Windows). `sessionStart`, `userPromptSubmitted`, `preToolUse`, `postToolUse`, `agentStop` e `sessionEnd` vêm de `[R]`; `preCompact`, `postToolUse.large-output`, `postToolUse.additionalContext` e tudo em `claude-format/` vêm de `[L]`. Sanitização: diretório do projeto vira `C:\work\project`, `COPILOT_HOME` vira `C:\Users\user\.copilot`, perfil vira `C:\Users\user`. IDs de sessão e de tool call são os originais (aleatórios).

## Não testado

- Eventos de subagente, `permissionRequest`, `notification`, `errorOccurred`, `userPromptTransformed`, `preMcpToolCall`.
- Resultado de ferramenta MCP e `resultType` diferente de `success`.
- Modo interativo, inclusive o prompt de confiança.
- `modifiedResult` e `additionalContext` de `sessionStart` após `resume` ou compactação (só o disparo foi observado).
- Timeout padrão de 30 s; hooks em `.github/copilot/settings.json`; macOS e Linux.
- `modifiedResult` com vários hooks concorrentes (precedência).

## Convivência: no-op por plataforma

Prova `[L]` (stub local, zero chamadas a modelo), em projetos temporários com `.claude/settings.local.json` e `.github/hooks/aether.json`. Entrada testada:

```json
{ "type": "command", "command": "node", "args": ["<abs>/probe.cjs", "..."], "powershell": "exit 0", "bash": "exit 0", "timeout": 30 }
```

Eventos: `SessionStart`, `UserPromptSubmit`, `PreToolUse` (com `matcher: "Bash"` e sem matcher, em execuções separadas), `PostToolUse` e `PreCompact` (`auto`).

| Caso | Probe do Claude | Ferramentas | Hook de `.github/` | Erros de hook |
| :--- | :--- | :--- | :--- | :--- |
| Com `powershell`/`bash`, matcher `Bash` | não rodou | não negadas, resultado intacto | 1 vez por evento | nenhum |
| Com `powershell`/`bash`, sem matcher | não rodou | idem (`powershell` e `view`) | 1 vez por evento | nenhum |
| Controle sem os campos, matcher `Bash` | não rodou | `powershell` negada, `view` passa | 1 vez por evento | `repo settings ... code 1` |
| Controle sem os campos, sem matcher | não rodou | as duas negadas | 1 vez por evento | idem, também em `PreCompact` |

"1 vez por evento": com duas chamadas de ferramenta, `preToolUse` e `postToolUse` rodaram 2 vezes (uma por chamada).

**Precedência no Windows** (campos presentes na mesma entrada, observado no `SessionStart`): `windows` > `powershell` > `command` > `bash`. Logo, `bash: "exit 0"` sozinho **não** protege no Windows, porque `command: "node"` vence. `linux` e `osx` são ignorados no Windows. `bash`, `linux` e `osx` em Linux e macOS não foram testados.

**`exec` não serve como alternativa aqui.** `exec` junto com `command`, `bash`, `powershell` ou `windows` é inválido. Em `.github/hooks/`, o arquivo inteiro é rejeitado. Em `.claude/settings.local.json`, o host registra `Ignored invalid repository settings` e nenhum hook do arquivo rodou, o que derrubaria também hooks do usuário. `exec` sozinho funciona no Copilot, mas não tem `command`, exigido pelo formato do Claude Code.

**Custo do no-op** (`hook.start` até `hook.end` de `preToolUse` em `events.jsonl`, 2 execuções de 5 amostras, medianas):

| Entrada | Mediana |
| :--- | :--- |
| `powershell: "exit 0"` | 304 a 308 ms |
| `windows: "exit 0"` | 298 a 304 ms |
| `exec: "cmd" /c exit 0` (só referência) | 46 a 47 ms |
| `command: node -e ""` (referência) | 425 a 433 ms |

O custo é o da inicialização do `pwsh` e se soma a cada evento casado, por entrada. Se o usuário alterar `powershellFlags`, o valor muda (não testado).

**Não testado:** o lado do Claude Code (se ele aceita `powershell`/`bash` como chaves extras e continua usando `command` + `args`). Isso precisa de prova no host Claude antes de adotar. Sem fixtures novas: os payloads têm a mesma forma dos já capturados.
