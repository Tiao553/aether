# Captura nativa: Antigravity CLI (`agy`) 1.6.4

Data: 2026-12-24. Windows 11. Modo headless (`-p`, `stream-json`). Modelo `gemini-4-hydrogen-low`.
O `agy` atualizou-se sozinho de 1.5.32 para 1.6.4 no mesmo dia, depois da captura de `../1.5.32`.

## Sem payloads crus

Os logs do E2E (`scripts/e2e/antigravity.mjs`) têm `stream-json` e telemetria, **não o stdin bruto dos hooks**. Não há, portanto,
`*.stdin.json` desta versão: os fixtures de `../1.5.32` continuam sendo a única amostra de formato.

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

## `{}` em `PreToolUse` e permissão

`--enforce`, autorização válida, `--conversation`, sem `--dangerously-skip-permissions`, sessão `strict` + `ask`.
O hook respondeu `{}` (telemetria `observe`, `authorized`) e o host **negou** o `run_command`:
`permission check failed for unsandboxed "node touch.cjs asked.txt …": user denied permission to run command`,
com `denied_actions: [{action: "command"}]` no resultado. O arquivo não foi criado. `{}` não aprova a ferramenta.

Coerente com o changelog local (1.5.30: JSON sem `decision` vira `allow` "with normal permission checks").

Limite: provado em `strict`. No modo padrão de `-p` desta máquina o comando rodou (execução 1) sem controle sem o
hook; a causa provável é a aprovação do próprio modo (Auto mode é o padrão documentado em `-p`), **não provada**.
