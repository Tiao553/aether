# Captura nativa: Antigravity CLI (`agy`) 1.6.4

Data: 2026-12-24. Windows 11. Modo headless (`-p`, `stream-json`). Modelo `gemini-4-hydrogen-low`.
O `agy` atualizou-se sozinho de 1.5.32 para 1.6.4 no mesmo dia, depois da captura de `../1.5.32`.

## Payloads crus

O E2E (`scripts/e2e/antigravity.mjs`) grava o `stdin` bruto por um hook de terceiro (`0-stdin-recorder`, no mesmo
`.agents/hooks.json`, sempre `{}`), em `<logs>/raw-stdin/`. Ele não faz chamada a mais e prova a convivência: os dois
hooks rodaram em todos os eventos e o `uninstall` do Aether deixou só o gravador.

- `*.stdin.json`: payloads brutos, sanitizados como os de `../1.5.32` (usuário, caminho do projeto `C:\work\my project`,
  repositório `C:\work\aether`, ids de conversa, sufixo do projeto temporário) e com as linhas de enchimento elididas.
- `*.stdout.json`: **reconstruídos do efeito registrado pelo host**, porque o gravador só vê o `stdin`: o texto injetado vem
  do passo `SYSTEM_MESSAGE` do transcript da própria conversa, o `reason` e o `overwriteResult` vêm do `stream-json`.
- Sem `PostToolUse.read_file`, `PostToolUse.background` e `Stop.error`: o cenário não provoca esses casos.
- Formato: as mesmas chaves da `1.5.32` em `SessionStart`, `PreInvocation`, `PostInvocation`, `PreToolUse`, `PostToolUse`
  e `Stop` (`toolCall.args.Path` só aparece em `read_file`, não exercitado aqui). O adapter não precisou mudar.
- O `PostToolUse` truncado tem o mesmo aviso, o mesmo marcador de prévia e 10239 bytes, como na `1.5.32`.

## Ordem dos hooks

Na execução em que o gravador ficou **depois** do hook do Aether, o `PostToolUse` dele já trouxe `result` trocado pelo
Aether. Ou seja: um hook de terceiro posterior vê a saída reduzida, e um anterior vê a original. As fixtures são da execução
com o gravador em primeiro.

## O que se sabe do formato

Nenhuma divergência observada **no que o adapter lê ou escreve**; campos que ele não lê não foram comparados.

| Item | Evidência em 1.6.4 |
| :--- | :--- |
| `conversationId`, `invocationNum`, `initialNumSteps`, `toolCall.name`, `toolCall.id`, `stepIdx` | eventos normalizados e registrados na telemetria |
| `result`, `artifactDirectoryPath`, `.system_generated/steps/<stepIdx>/output.txt` | saída trocada com `original_complete: true`; SHA-256 do restore igual ao do arquivo |
| Cabeçalho `Command exited with code 0.\n\nCommand output:\n` | restore igual a cabeçalho + bytes do emissor |
| `injectSteps`, `overwriteResult`, `decision: "deny"` | efeito observado no modelo e nas ferramentas |
| `permission check failed …` e `denied_actions` no `stream-json` | recusa de permissão do host (chamada 3) |
| `{}` em `SessionStart`, `PreInvocation`, `PostToolUse` | nenhuma falha do hook `aether` no log do host |

## Execuções do E2E

| Execução | Resultado | Observação |
| :--- | :--- | :--- |
| 1 | FAIL | Chamadas 1 e 2 PASS. A chamada 3 supôs que `-p` sem a flag negaria o comando; a sessão usava as permissões padrão da máquina e ele rodou |
| 2 | **PASS** (3 chamadas) | Chamada 3 com `--settings`: `toolPermission=strict` e `ask: ["command(node)"]`, confirmados no log do host |
| 3 (correções da rodada 1) | **PASS** (3 chamadas) | Gravador depois do Aether; digests globais iguais |
| 4 (correções da rodada 1) | **PASS** (3 chamadas) | Gravador antes do Aether; origem das fixtures; digests globais iguais |

## `{}` em `PreToolUse` e permissão

`--enforce`, autorização válida, `--conversation`, sem `--dangerously-skip-permissions`, sessão `strict` + `ask`.
O hook respondeu `{}` (telemetria `observe`, `authorized`) e o host **negou** o `run_command`:
`permission check failed for unsandboxed "node touch.cjs asked.txt …": user denied permission to run command`,
com `denied_actions: [{action: "command"}]` no resultado. O arquivo não foi criado. `{}` não aprova a ferramenta.

Coerente com o changelog local (1.5.30: JSON sem `decision` vira `allow` "with normal permission checks").

Limite: provado em `strict`. No modo padrão de `-p` desta máquina o comando rodou (execução 1) sem controle sem o
hook; a causa provável é a aprovação do próprio modo (Auto mode é o padrão documentado em `-p`), **não provada**.
