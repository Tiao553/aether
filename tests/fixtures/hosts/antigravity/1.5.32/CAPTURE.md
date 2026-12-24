# Captura nativa: Antigravity CLI (`agy`) 1.5.32

Data: 2026-12-24. Windows 11. Modo headless (`-p`). Modelo `gemini-4-hydrogen-low`.

## Método

Projeto Git temporário fora do repositório, com espaço no caminho (`%TEMP%\aether agy XXXXXX`), `.agents/hooks.json`
próprio e `capture.js` (Node, sem dependências). O script gravou stdin cru, argv, cwd, nomes de variáveis de ambiente
e resposta. Nonces gerados em execução provaram o que o modelo viu. O script foi ensaiado com JSON à mão antes das chamadas.

```text
agy --version | --help | changelog | models        (sem modelo)
1) agy --model gemini-4-hydrogen-low --dangerously-skip-permissions --output-format stream-json
       --log-file <scratch>/call1.log --print-timeout 170s -p "<6 comandos>"
2) AGY_CLI_AUTO_COMPACT_OVERRIDE=20000 agy ... --conversation <id da chamada 1> -p "<3 passos>"
3) AGY_CLI_AUTO_COMPACT_OVERRIDE=45000 agy ... (conversa nova) -p "<4 passos>"
```

`CLAUDECODE` e `CLAUDE_CODE_*` foram removidos do ambiente. **Chamadas usadas: 3 de 3.** A chamada 2 falhou antes de o
modelo responder: `context summarization: sync trigger serialize: maxMessageTokens must be positive, got 0`
(limite de compactação abaixo do contexto base), exit `3`.

`--dangerously-skip-permissions` foi usado nas três, só no projeto temporário.

## Capacidades

| Evento lógico | Evento nativo | Efeito tentado | Observado | Evidência | Classe |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `session.start` | `SessionStart` | `injectSteps.systemMessage` | Modelo repetiu o nonce. Não disparou ao retomar (`--conversation`) | chamadas 1, 2, 3 | INJ (só conversa nova) |
| `pre.prompt` | `PreInvocation`, `invocationNum == 0` | idem | Modelo repetiu o nonce. Na retomada volta a `0` | chamadas 1, 2 | INJ |
| `pre.tool` | `PreToolUse` | `decision: deny` | Ferramenta não executou (arquivo ausente); modelo recebeu o `reason`. Vale mesmo com `--dangerously-skip-permissions` | chamada 1 | Bloqueio provado |
| `pre.tool` | `PreToolUse` | exit `2` sem JSON | **Falha aberta**: comando executou; log `pre-tool hook ... exit status 2` | chamada 1 | n/a |
| `pre.tool` | `PreToolUse` | timeout 5 s, hook dormindo 9 s | **Falha aberta**: comando executou | chamada 1 | n/a |
| `post.tool` | `PostToolUse` | `overwriteResult` em `run_command` | Modelo relatou só o texto trocado, com saída curta (chamada 1) e saída de 156 kB (chamada 3) | chamadas 1, 3 | TRF (`run_command`) |
| `compaction` | nenhum | `PreCompact`, `PostCompact`, `Compaction` no `hooks.json` | Compactação ocorreu (passo `CHECKPOINT`) e nenhum desses disparou; `SessionStart` não voltou | chamada 3 | N/D |
| `pre.model` | `PreInvocation` | observar | Dispara antes de cada chamada de modelo, com `invocationNum` 0, 1, 2... | chamadas 1, 3 | OBS/INJ |
| (extra) | `PostInvocation`, `Stop` | `{}` | Disparam | chamadas 1, 3 | OBS |
| (extra) | `UserPromptSubmit`, `SessionEnd` em `.agents/hooks.json` | gravar | Não dispararam | chamadas 2, 3 | N/D |

## `post.tool`: a documentação local está errada em um ponto

`docs/hooks.md` diz que o hook não recebe o resultado original. **Observado: o stdin do `PostToolUse` traz `result`**
(string), além de `error`.

- `result` é o que o modelo veria. Para `run_command` longo, vem truncado pelo host: 10239 bytes
  (SHA-256 `ecd8a484427189669728114e75836b8288ea0b5782c4f5a4cf01043012a83ef9`), com aviso e URI do arquivo completo.
- Saída completa: `<artifactDirectoryPath>\.system_generated\steps\<stepIdx>\output.txt`. No instante do hook o arquivo
  **já existe e está completo** (156292 bytes; início, meio e fim presentes). SHA-256 da chamada 3:
  `5c9151efb08d9a1609b1c39cc8e858a6dc2701553ffd41101034d4e61cee4674`. Depois do overwrite, o SHA-256 continuou o mesmo (chamada 3,
  conferido nos hooks seguintes). O conteúdo inclui o cabeçalho `Command exited with code N.`.
- `output.txt` existiu para todos os `run_command` concluídos, curtos ou longos.
- `read_file` (nome nativo observado, não `view_file`): **não houve `output.txt`**. `result` teve 46317 bytes
  (SHA-256 `199d35f9de8eb8653ee08973d8eb7403ed4c5a67954b43d06e15332d382f2b3d`), já paginado pela própria ferramenta
  no limite de 46080 bytes. O restante está no arquivo lido.
- `overwriteResult` troca o que vai para o modelo e para o transcript, mas **não apaga `output.txt`**: o original
  continua no disco e o modelo pode lê-lo. Não serve como redação de segredo.
- Comando em segundo plano (`WaitMsBeforeAsync` curto): o modelo recebe na hora um aviso de tarefa; o `PostToolUse`
  só chega quando o processo termina, depois de ferramentas posteriores. Trocar a saída ali não altera o que o modelo
  já recebeu. Log da tarefa: `.system_generated\tasks\task-<stepIdx>.log`.

Conclusão: `post.tool` **não** precisa ser só `OBS`. `TRF` está provado para `run_command` síncrono.
Para outras ferramentas há leitura do resultado no payload, mas a troca não foi testada.

## Transcript

`transcriptPath` aponta para `.system_generated\logs\transcript_full.jsonl`. JSONL com `step_index`, `source`, `type`
(`USER_INPUT`, `SYSTEM_MESSAGE`, `PLANNER_RESPONSE`, `GENERIC`, `CHECKPOINT`), `status`, `created_at`, `content`
(mais `exit_code`, `error`, `tool_calls` e contagens de tokens conforme o tipo). No instante do `PostToolUse` o passo
atual **ainda não está gravado**. Depois, o passo `GENERIC` de saída longa guarda só a prévia truncada.
Portanto o transcript não serve para recuperar a saída; `output.txt` serve.

## Compactação

Não há evento. O passo `CHECKPOINT` apareceu entre invocações na chamada 3, e depois dele o modelo respondeu `NONE`
para os code words: **o conteúdo injetado por `SessionStart`/`PreInvocation` se perde na compactação**. O payload de
`PreInvocation` não ganha campo que avise. Detecção possível (não testada em hook): procurar `type: CHECKPOINT` no
transcript. O log emitiu `no messages fit the executor budget`.

## Configuração

- Projeto: `<raiz>\.agents\hooks.json`. Usuário: `%USERPROFILE%\.gemini\config\hooks.json`. Plugins:
  `%USERPROFILE%\.gemini\config\plugins\<nome>\hooks.json`.
- Formato: objeto cujas chaves de topo são nomes de hook. `PreToolUse`/`PostToolUse` usam `matcher` + `hooks`;
  os demais são listas planas. `timeout` em segundos (padrão documentado: 30, não testado).
- Tolerância observada: chave desconhecida dentro de um hook nomeado (`xUnknownKey`), chave desconhecida no handler
  (`xOther`) e nomes de evento desconhecidos não impediram o carregamento. **Não testado**: chave de topo que não seja
  objeto, e JSON inválido.
- Documentado: a saída (stdout) é protojson estrito; chave desconhecida invalida a resposta.
- Confiança: os hooks de workspace dispararam em pasta temporária nova, ausente de `trustedWorkspaces`, sem flag de
  confiança. `settings.json` não mudou. O comportamento interativo (diálogo de confiança) não foi testado.
- Não há flag para ignorar hooks do usuário. Os globais também disparam: o log carregou 4 hooks nomeados globais sem o
  workspace e 7 com ele, e o plugin `brief-spec` injetou mensagens em `SessionStart` e `PreInvocation` junto com as
  nossas. A execução dos `PreToolUse` globais (`security-guard`, telemetria) não foi observada diretamente.

## Windows

- Execução observada: `cmd /s /c "<command>"`, filho de `agy.exe`.
- cwd do processo: a pasta do `hooks.json` (`.agents`). A raiz do projeto vem em `workspacePaths[0]` e `cwd` do payload.
- Funcionaram: caminho relativo; script com caminho absoluto com espaço entre aspas; executável
  `"C:\Program Files\nodejs\node.exe"` entre aspas; executável e script, ambos entre aspas. `%CD%` é expandido
  pelo `cmd`, então `%` em caminho é risco.
- **Timeout não mata a árvore de processos**: o `node` do hook que estourou 5 s continuou e gravou arquivo aos ~10 s.
- Ambiente específico do host: só `ANTIGRAVITY_CONVERSATION_ID`. Não há variável com a raiz do projeto.

## Identificadores e contrato

- `conversationId` e `rootConversationId` (UUID); estável na retomada.
- `toolCall.id` (`call_<número>`) igual em `PreToolUse` e `PostToolUse`; `stepIdx` igual nos dois.
- Não há id de evento. Para `PreInvocation`: `conversationId` + `initialNumSteps` + `invocationNum`.
- Todo payload traz `lastUserInput` com o prompt inteiro: tratar como dado sensível.
- `{}` em `PreToolUse` é o "sem decisão" (changelog e documentação; **não testado** nesta captura). Devolver
  `"allow"` significa aprovar automaticamente, o que um hook de observação não deve fazer.

## Fixtures

Sanitizados: usuário, caminho do projeto (`C:\work\my project`), ids de conversa. Linhas repetitivas de `result`
foram substituídas por `<fixture: N lines elided>`. `*.stdout.json` existe só para respostas com efeito comprovado.
`PostToolUse.read_file`, `PostToolUse.background`, `PreInvocation.follow-up`, `PreInvocation.resume`,
`PostInvocation`, `Stop` e `Stop.error` têm só a entrada.

## Não testado

Modo interativo; IDE e Antigravity 2.0; `overwriteResult` fora de `run_command`; `overwrite` de argumentos; `ask` e
`force_ask`; `terminationBehavior`; `/compact` manual; execução a partir de subpasta; hooks de usuário e de plugin
próprios; `SessionStart` após compactação em conversa retomada; saída acima de 156 kB.

## Escritas e digests

`hook-digests.sh` antes da primeira chamada e depois da última: **sem diferença**. O próprio `agy` gravou duas
conversas em `~/.gemini/antigravity-cli/brain/` (estado normal do host). Nenhum arquivo de credencial foi aberto.
