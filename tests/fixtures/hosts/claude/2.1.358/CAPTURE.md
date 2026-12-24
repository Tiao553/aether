# Captura nativa: Claude Code 2.1.358

| Item | Valor |
| :--- | :--- |
| Data | 2026-12-24 |
| Host | Claude Code `2.1.358` (`claude.exe`), Windows 11 `10.0.26300`, Node `v24.19.0`, Git Bash instalado |
| Modelo | `haiku` (resolvido pelo host como `claude-haiku-5-5`) |
| Chamadas headless com modelo | **2 de 3** (`call1`, `call2`). `call2` é um processo com 3 mensagens via `stream-json`, a primeira `/compact` |
| Execuções sem modelo | `--version`, `--help`, `--init-only` (1 na captura principal, 4 na complementar), `doctor` (2) |
| Projeto | repositório Git temporário fora do repo, caminho com espaços e `ç` |

## Comandos

Ambiente do processo filho: variáveis `CLAUDE*`, `CLAUDECODE` e `AI_AGENT` removidas. `cwd` = projeto temporário.

```text
claude --setting-sources project,local --strict-mcp-config --model haiku --init-only --debug-file <tmp>/init.debug.log

claude -p --output-format stream-json --verbose --include-hook-events --setting-sources project,local
  --strict-mcp-config --model haiku --tools Bash,Read --allowedTools Bash,Read
  --debug-file <tmp>/call1.debug.log "<prompt com 6 passos>"

claude -p --output-format stream-json --verbose --include-hook-events --setting-sources project,local
  --strict-mcp-config --model haiku --tools Bash,Read --allowedTools Bash,Read
  --input-format stream-json --resume <session_id> --debug-file <tmp>/call2.debug.log
  # stdin: "/compact", depois "liste os códigos AETHER- visíveis", depois "rode 3 comandos"
```

`--include-hook-events` funciona e emite `hook_started`/`hook_response`. Nos logs de debug só aparecem os hooks do projeto
temporário: `--setting-sources project,local` isolou os hooks de usuário. Plugins embutidos do binário continuam carregados.

## Configuração usada (`.claude/settings.local.json`)

```json
{
  "_aetherUnknownTopKey": { "v": 1 },
  "hooks": {
    "PreToolUse": [
      { "hooks": [ { "type": "command", "command": "node",
        "args": ["${CLAUDE_PROJECT_DIR}/.claude/hooks dir/probe hook.cjs", "--out", "<dir>", "--form", "exec",
                 "--meta", "a b & %PATH% $HOME \"q\" ç"], "timeout": 30 } ] } ]
  }
}
```

A mesma entrada foi registrada em `SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `PostToolUseFailure`,
`PreCompact`, `PostCompact`, `PreModelSwitch`, `PostModelSwitch`, `Stop` e `SessionEnd`, sem `matcher`. Havia ainda uma
segunda entrada em `SessionStart` em forma shell (`command` sem `args`) como controle, e chaves desconhecidas no topo,
no grupo e na entrada do hook.

## Capacidades

| Evento | Efeito tentado | Efeito observado | Evidência | Classe |
| :--- | :--- | :--- | :--- | :--- |
| `SessionStart` (`startup`) | `hookSpecificOutput.additionalContext` | Modelo citou o nonce e a origem | resposta da `call1` | **INJ** |
| `SessionStart` (`resume`) | idem | Modelo citou o nonce | resposta da `call2` | **INJ** |
| `SessionStart` (`compact`) | idem | Dispara após `/compact`; modelo citou o nonce, que não existia antes da compactação | resposta da `call2` | **INJ** |
| `UserPromptSubmit` | `additionalContext` | Modelo citou o nonce | resposta da `call1` | **INJ** |
| `PreToolUse` | `permissionDecision: "deny"` com razão | Ferramenta não executou (`denied.txt` ausente) mesmo com `--allowedTools Bash`; modelo recebeu `PreToolUse:Bash hook error: <razão>`; aparece em `permission_denials` | `call1` | **INJ** (bloqueio) |
| `PreToolUse` | exit `2` | Bloqueou (`exit2.txt` ausente); o texto entregue ao modelo inclui o comando do hook com os `args` e o `stderr` | `call2` | bloqueia: evitar |
| `PreToolUse` | exit `1` | Não bloqueou (`exit1.txt` criado, modelo recebeu `ran`) | `call2` | falha aberta |
| `PostToolUse` (`Bash`) | `updatedToolOutput` objeto `{stdout,stderr,interrupted,isImage}` | Modelo recebeu só o texto trocado | `tool_result` no stream e resposta | **TRF** |
| `PostToolUse` (`Bash`) | `updatedToolOutput` **string** | **Ignorado sem erro**: modelo recebeu o original | `call1`, passo 2 | forma errada = sem efeito |
| `PostToolUse` (`Read`) | `updatedToolOutput` clonado de `tool_response`, com `file.content` trocado | Modelo recebeu o texto trocado | `call1`, passo 3 | **TRF** |
| `PostToolUse` (`Bash`, saída de 140.051 bytes) | objeto `{stdout,...}` curto | Modelo recebeu só o substituto, sem prévia nem caminho do arquivo persistido | `call2`, `tool_result` | **TRF** |
| `PostToolUseFailure` | só observar | Comando com exit `3` dispara este evento, **não** `PostToolUse`; traz `error` (string) e `is_interrupt` | `call1` | **OBS** |
| `PreCompact` | só observar (stdout vazio) | Dispara em headless com `/compact`; `trigger: "manual"`, `custom_instructions: null` | `call2` | **OBS** |
| `PostCompact` | só observar | Dispara; traz `compact_summary` | `call2` | **OBS** |
| `Stop`, `SessionEnd` | só observar | Disparam | `call1`, `call2`, `init` | **OBS** (fora do escopo R5) |
| `PreModelSwitch`, `PostModelSwitch` | só observar | Não dispararam (não houve troca de modelo) | ausência | **N/D** nesta captura |
| `pre.model` (antes de cada requisição) | n/a | Não há evento assim na documentação; `PreModelSwitch` é só troca de modelo | documentação | **N/D** |

## Saída longa

- O hook **não recebe a saída completa**: `tool_response.stdout` veio com exatamente **30.000 caracteres**
  (SHA-256 `446d5711f81969e73c86981ce8fa7938cb31ead7ffead4bc8681c4db9f48c79f`), com o sentinela do início e sem os do meio e do fim.
- O payload traz `persistedOutputPath` e `persistedOutputSize: 140051`.
- O arquivo persistido é byte a byte igual à saída do programa: 140.051 bytes, SHA-256
  `326197ac9b041df551c21d3ded8c916520fe50767dde9588070784c3b53dfbd8` nos dois. **Para guardar e restaurar com SHA idêntico,
  o adapter precisa ler `persistedOutputPath`.** Sem hook de troca, o modelo recebe `<persisted-output>` com prévia e o caminho.
- O caminho fica sob `~/.claude/projects/...`, fora do projeto: o adapter deve validar o caminho antes de ler.

## Ordem dos eventos e identificadores

Ordem observada na `call2`: `SessionStart(resume)` → `PreCompact` → `SessionStart(compact)` → `PostCompact`.
O checkpoint tem de ser gravado em `PreCompact`; `PostCompact` chega **depois** do `SessionStart(compact)`.
`/compact` não disparou `UserPromptSubmit`.

| Campo | Observado |
| :--- | :--- |
| `session_id` | Igual na `call1`, no `--resume` e depois da compactação |
| `tool_use_id` | Único por chamada; igual em `PreToolUse` e `PostToolUse`/`PostToolUseFailure` |
| `prompt_id` | Por prompt; ausente em `SessionStart` `startup`/`resume`, presente em `compact` |
| `model` | Ausente em `SessionStart` `startup`/`resume`; presente em `compact`, eventos de ferramenta e `Stop` |
| ID de evento | **Não existe.** `SessionStart` e `PreCompact` não têm chave única própria (C-10) |
| `SessionStart(resume)` | Campos extras: `seconds_since_last_response`, `context_tokens`, `prompt_cache_likely_expired`, `estimated_cache_write_usd` |

## Windows

- **Forma exec (`command` + `args`) funciona** com espaço e `ç` no caminho. O pai do processo do hook é `claude.exe` (sem shell).
  Cada item de `args` chegou literal (`&`, `%PATH%`, `$HOME`, aspas); só `${CLAUDE_PROJECT_DIR}` foi substituído.
- Forma shell (sem `args`) roda em **Git Bash** (`claude.exe` → `bash.exe` → `bash.exe` → `node`).
- Exec exige executável real (documentado: `.cmd`/`.bat`, como shims npm, não funcionam). Para o Aether, usar
  `command: "node"` + caminho do `bin.js`; não usar `command: "aether"`.
- `cwd` do processo = `cwd` do payload = `CLAUDE_PROJECT_DIR` (nesta captura, sessão iniciada na raiz).
- `stdin`: JSON UTF-8, sem BOM, terminado em `\n`.
- Variáveis vistas no hook (só nomes): `AI_AGENT`, `CLAUDECODE`, `CLAUDE_CODE_CHILD_NOTES_DIR`, `CLAUDE_CODE_CHILD_SESSION`,
  `CLAUDE_CODE_ENTRYPOINT`, `CLAUDE_CODE_MESSAGING_SOCKET`, `CLAUDE_CODE_MESSAGING_TOKEN`, `CLAUDE_CODE_SESSION_ATTENDED`,
  `CLAUDE_CODE_SESSION_ID` (igual ao `session_id`), `CLAUDE_CODE_STARTER_READS_FOLDER_SETTINGS`, `CLAUDE_ENV_FILE`,
  `CLAUDE_PID`, `CLAUDE_PROJECT_DIR`. Há um token no ambiente do hook: nunca gravar valores de ambiente.
- Duração medida pelo host (log de debug) para o hook Node trivial: 75 a 200 ms. Os valores de 1,4 a 1,8 s em `SessionStart`
  incluem uma consulta PowerShell feita pelo próprio probe.

## Configuração, confiança e chaves desconhecidas

- Observado: chaves desconhecidas no topo, no grupo e na entrada do hook não impediram o carregamento nem a execução (em `-p`).
  Não foi testado `claude doctor` nem a sessão interativa. Manifesto do Aether deve ficar fora do arquivo do host.
- Documentado: usuário `~/.claude/settings.json` (ou `CLAUDE_CONFIG_DIR`); projeto `.claude/settings.json` (versionado) e
  `.claude/settings.local.json` (pessoal). Entradas de hooks de vários níveis são somadas. JSON estrito.
- Documentado: no **Windows** o `settings.local.json` é lido do diretório onde a sessão começou, não da raiz do Git.
- Documentado: em sessão interativa, hooks de qualquer arquivo de settings só rodam depois do diálogo de confiança da pasta;
  `-p` nunca mostra o diálogo e trata a pasta como confiável. O estado fica em `~/.claude.json`, que também guarda dados de
  conta: **não foi lido**. `host status` deve reportar confiança como `UNKNOWN`. `disableAllHooks` desliga os hooks.
- Documentado: `-p` ignora em silêncio (no formato `json`/`stream-json`) settings inválidos.
- Documentado: timeout padrão de hook `command` 600 s; `UserPromptSubmit` 30 s; `SessionEnd` 1,5 s no total.
  Timeout em `PreToolUse` não bloqueia, salvo `onFailure: "block"`.
- Documentado: `additionalContext` e stdout simples limitados a 10.000 caracteres. Em `SessionStart` e `UserPromptSubmit`,
  stdout que não é JSON vira contexto; em `PreCompact`, stdout vira instrução do resumo. **O adapter só pode escrever JSON
  de resposta no stdout, e nada em `PreCompact`.** Exit `2` bloqueia `PreToolUse`, `UserPromptSubmit` e `PreCompact`.

Fontes: <https://code.claude.com/docs/en/hooks.md> e <https://code.claude.com/docs/en/settings.md> (lidas em 2026-12-24; a
documentação é a corrente, não uma página fixada na 2.1.358).

## Prova complementar sem modelo: campos `powershell`/`bash` e subdiretório

Feita em 2026-12-24 só com `--init-only` (dispara `SessionStart` e `SessionEnd`) e `claude doctor`. Zero chamadas ao modelo.
Motivo: o Copilot CLI também lê `.claude/settings*.json`; a hipótese é que ele use estes campos e o Claude os ignore.

```json
{ "type": "command", "command": "node", "args": ["<caminho absoluto com espaço e ç>/probe.cjs", "..."],
  "powershell": "exit 0", "bash": "exit 0", "timeout": 30 }
```

| Ponto | Observado no Claude Code 2.1.358 |
| :--- | :--- |
| Carregamento | Nenhuma linha `[WARN]`/`[ERROR]` no log de debug além de certificados CA do sistema; nenhuma menção aos campos |
| Forma executada | Exec: o probe rodou (não o no-op), cadeia de pais começa em `claude.exe`, sem shell, `args` literais |
| stdout | JSON aceito (`SessionStart ... provided additionalContext`) |
| `claude doctor` | Não acusa os campos. Controle: no mesmo comando, um `timeout` string e um evento inexistente aparecem em `Invalid settings` |

Não testado: os campos em `PreToolUse`/`PostToolUse`/`PreCompact` (mesmo tipo de entrada, mas não exercitado), sessão interativa
e o lado do Copilot. Os campos não são documentados para o Claude Code; uma versão futura pode passar a tratá-los.

### Sessão iniciada em subdiretório (`sub dir/deeper` de um repositório Git)

| Configuração na raiz | Resultado |
| :--- | :--- |
| `.claude/settings.local.json` | **Não é lido**: nenhum hook rodou; o host procura `sub dir/deeper/.claude/settings.local.json` |
| `.claude/settings.json` | **Não é lido**: nenhum hook rodou |
| Mesmo arquivo forçado com `--settings` | Hook rodou; `cwd` do processo = `cwd` do payload = `CLAUDE_PROJECT_DIR` = **o subdiretório**, não a raiz do Git |

Consequências: a instalação de projeto só vale para sessões abertas no diretório onde o arquivo está; `CLAUDE_PROJECT_DIR`
não serve para achar a raiz do Git. Testado só em modo não interativo.

## Fixtures

`<evento>[.<variante>].stdin.json` é o payload nativo; `.stdout.json` é a resposta que teve efeito comprovado.
Sanitização: home → `C:\Users\user`, projeto → `C:\work\proj with space ç`, IDs de sessão, prompt, tool e arquivo persistido
trocados por marcadores estáveis. Nomes de chaves, tipos e ordem preservados.
Os nonces `AETHER-*` são sintéticos.

**Três campos foram encurtados** com o marcador `<SHORTENED_IN_FIXTURE …>`:

| Campo | Caracteres originais | SHA-256 do original |
| :--- | ---: | :--- |
| `PostToolUse.Bash-large` `tool_response.stdout` | 30.000 | `446d5711f81969e73c86981ce8fa7938cb31ead7ffead4bc8681c4db9f48c79f` |
| `PostCompact` `compact_summary` | 5.063 (5.064 bytes) | `31b32703c07b326021bcbabe1c76a19375cafdbc674fea41d027f934bf822305` |
| `Stop` `last_assistant_message` | 893 | `05190261f697be09850f764e424b4e481c016a05738216d772b9b586ff92c4b9` |

## Não testado

- Compactação automática (`trigger: "auto"`), `clear`, `fork`, subagentes (`agent_id`).
- Sessão interativa e diálogo de confiança; `claude doctor`; escopo de usuário; sessão iniciada em subdiretório.
- Timeout de hook, `onFailure`, hook com `node` ausente, limite de `additionalContext`.
- `updatedToolOutput` para `Edit`, `Write`, `PowerShell`, `Grep`, `Glob` e ferramentas MCP.
- `deny` sob `bypassPermissions`; exit `2` em `UserPromptSubmit`/`PreCompact` (só documentado).

## Efeitos colaterais na máquina

Digests dos arquivos globais de hooks iguais antes e depois desta captura. O próprio host, ao rodar, grava a sessão em
`~/.claude/projects/<slug do projeto temporário>/` (necessário para `--resume`) e pode registrar o projeto temporário em
`~/.claude.json` (não lido). Nada disso foi removido.
