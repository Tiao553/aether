# ADR-006: Adapters de Host por Hooks de Ciclo de Vida (Claude Code, Codex, Copilot CLI, Antigravity)

| Atributo | Valor |
| :--- | :--- |
| **ID** | `ADR-006` |
| **Status** | `ACCEPTED` (`2026-12-24`, ship do R5) |
| **Date** | `2026-12-24` |
| **Round** | `R5-HARNESS-ADAPTERS` |
| **Deciders** | `design-agent`, sobre a direção do orquestrador |
| **Evidência** | `tests/fixtures/hosts/<host>/<versão>/CAPTURE.md`; [CAPABILITY_MATRIX_HOSTS.md](CAPABILITY_MATRIX_HOSTS.md); [DESIGN](../.agents/sdd/archive/R5-HARNESS-ADAPTERS/DESIGN_R5_HARNESS_ADAPTERS.md) |

## Contexto

O Aether admite contexto, descarrega saídas e grava checkpoints, mas nenhum host o aciona. O R5 liga quatro hosts por hooks instaláveis e reversíveis. As capturas de `2026-12-24` (Claude Code `2.1.358`, Codex `0.172.0`, Copilot CLI `1.0.129`, `agy` `1.5.32`) mostraram que os hosts divergem em pontos que decidem a arquitetura: o Copilot também executa hooks de `.claude/` e falha **fechado** em `preToolUse`; o Codex trunca a saída antes do hook; o Antigravity não tem evento de compactação; nenhum envia id de evento.

## Decisão

1. **Piloto: Claude Code.** Troca de saída, bloqueio e injeção provados com modelo. Alternativa: Codex.
2. **Um handler, um port, quatro tradutores.** `aether hook run --host <id>` normaliza para `aether.HookEnvelope/v1` e chama os casos de uso existentes. Adapters só traduzem e declaram entradas de instalação.
3. **Falha aberta.** `hook run` sai `0` sempre; bloqueio é resposta JSON explícita, nunca exit code.
4. **Instalação reversível** com o 15º contrato, `aether.HostIntegrationManifest/v1`, que guarda o original para rollback byte a byte; edição por splice de JSON.
5. **Formas de comando:** Claude `command`+`args` com `powershell`/`bash` = `exit 0` mais guarda `COPILOT_CLI`; Copilot `exec`+`args` com loader `node -e`; Codex `<node> "<script>"` em `.codex/hooks.json` (no Windows, `<node>` é o caminho absoluto com as aspas abertas depois da unidade, `C:\"Program Files\nodejs\node.exe"`; fora dele, `node`); Antigravity linha `cmd` entre aspas sob a chave `aether`.
6. **Configuração por convenção** em `.aether/providers/` (inclui `themis.TaskAuthorization/v3`). Nenhum schema novo além do manifesto.
7. **Anunciar só o provado**, por versão exata; o resto é rebaixado.
8. **Sem daemon, sem LLM, sem dependência nova.**
9. **Em `pre.model` o Aether só observa, em todos os hosts.** Nota e reinjeção pendentes ficam guardadas para o próximo `pre.prompt` ou `session.start`.
10. **Arquivos de provider são lidos um a um.** Um arquivo quebrado é ignorado e nomeado na telemetria; qualquer autorização legível e válida decide; enquanto algum arquivo está ignorado, nenhuma remoção é anunciada.
11. **Nenhum executável vem do diretório atual:** `taskkill` e `cmd.exe` por caminho em `System32`, demais binários resolvidos no `PATH`, filhos com `NoDefaultCurrentDirectoryInExePath=1`. No comando instalado, Claude, Copilot e Antigravity já usavam o node por caminho absoluto; o Codex passa a usar também no Windows, porque o `cmd.exe` (fallback dele) pega um `node.exe` do diretório atual antes do `PATH`. Provado localmente em `powershell` 5.1, `pwsh` 7 e `cmd` com a linha literal; se o `cmd` receber a linha reescapada (`\"`), nem a forma antiga nem a nova rodam. O E2E nativo do Codex confirmou a forma nova em `7e7b6d7`. Risco residual: o comando de restauração no ponteiro continua `node "<bin.js>"` (o shell do modelo é desconhecido; em Git Bash a forma absoluta quebraria).

## Alternativas Rejeitadas

| Alternativa | Motivo |
| :--- | :--- |
| Claude em forma `command`+`args` pura | O Copilot executa `node` sem argumentos e nega as ferramentas (provado, host real com stub) |
| `exec` junto de `command` em `.claude/` | O Copilot invalida o arquivo inteiro, derrubando hooks do usuário (provado) |
| Claude em forma shell (string única) | Passa por Git Bash, custo e quoting; e o Copilot a executaria de fato |
| Copilot `exec` apontando direto para `bin.js` | Arquivo ausente daria exit 1, que nega a ferramenta |
| Bloqueio por exit `2` | No Codex/PowerShell vira `1`; no Antigravity falha aberto; no Claude expõe a linha de comando |
| Codex `decision:"block"` para reduzir a saída | O modelo recebe falha de script e o resto não roda; risco de repetir efeitos |
| `updatedToolOutput` como string | O Claude ignora sem erro |
| Re-serializar a configuração ao instalar | Perde formatação do usuário na desinstalação |
| `busy_timeout` atual de 5 s no hook | Estoura o orçamento de 500 ms |
| Admitir contexto em todo prompt | Sobe a revisão sem mudança e invalida o checkpoint |
| Daemon ou servidor de hooks | Fora do escopo local-first |

## Consequências

- **Benefícios:** uma implementação de regra e de rollback para os quatro; host nunca travado por erro tratável do Aether; capacidades verificáveis por fixture.
- **Trade-offs:** caminhos absolutos nos arquivos de hook (mover o Node ou o pacote exige reinstalar); com `--enforce` e autorização inválida todas as ferramentas são negadas; sem nenhuma autorização legível nada é bloqueado; no Antigravity, depois de uma compactação no meio do turno o contexto só volta no próximo prompt do usuário; payload com mais de 200 000 valores JSON recebe resposta neutra; o Copilot paga ~300 ms de `pwsh` por entrada `.claude` casada; o manifesto duplica conteúdo de configuração (mitigado com `0600` e `.gitignore`); offload não redige segredos.
- **Riscos abertos:** campos `powershell`/`bash` não documentados no Claude Code; precedência do Copilot fora do Windows não testada; falha de spawn do `node` no Copilot não testada; o `agy` se atualiza sozinho e uma versão nova cai para não verificada.

## Resultado do build (2026-12-24, Windows 11, headless)

| Host | Versão provada | E2E | Rebaixado ou limitado |
| :--- | :--- | :--- | :--- |
| Claude Code | `2.1.358` | `PASS` (a primeira execução falhou numa checagem do próprio teste sobre `PreCompact`) | `clear`, `fork` e compactação automática não provados |
| Codex | `0.172.0` | `PASS` | `post.tool` = `INJ` (ponteiro), `original_complete=false` em saída longa |
| Copilot CLI | `1.0.129` | `PASS` (a primeira execução foi `INCONCLUSIVE`: o modelo recusou os scripts) | Compactação e reinjeção só com `host-stub`; troca de saída só entre 16 e 20 KiB |
| Antigravity | `1.6.4` | `PASS` (a primeira execução falhou numa checagem: o teste não controlava o modo Auto do headless; causa provável, não provada) | `compaction` = `N/D`; payloads versionados das duas versões (`1.5.32` e `1.6.4`, mesmas chaves) |

- **Antigravity e `{}`:** o risco de auto-aprovação do design foi testado. Em sessão `strict` com regra `ask`, o hook respondeu `{}` e o host recusou a ferramenta pela própria checagem de permissão. `PreToolUse` continua instalado só com `--enforce`.
- **Copilot, reinjeção:** promovida de `N/D` para `INJ` com prova `[S]` (stub local), não `[M]`.
- **Versão em execução:** `AI_AGENT` (Claude), diretório do pacote em `COPILOT_CLI_RESOLVED_DIST_DIR` (Copilot) e identidade do binário gravada no manifesto (Codex e Antigravity). Versão não provada nunca nega nem troca saída.

## Fontes: troca do Context7 por documentação oficial

O Context7 MCP não está configurado no Claude Code desta máquina. No lugar foram usados: captura nativa; documentação oficial (<https://code.claude.com/docs/en/hooks.md>, <https://code.claude.com/docs/en/settings.md>, <https://learn.chatgpt.com/docs/hooks> e `openai/codex` tag `rust-v0.172.0`); ajuda local (`copilot help hooks|config|environment`, `schemas/api.schema.json` do pacote); e `~/.gemini/antigravity-cli/builtin/skills/agy-customizations/docs/hooks.md`. Páginas web são a versão corrente, não fixada na versão instalada; onde documentação e captura divergem, vale a captura:

| Documentação | Captura |
| :--- | :--- |
| Copilot descarta a saída de `userPromptSubmitted` de comando | `additionalContext` chegou ao modelo |
| Antigravity: `PostToolUse` não recebe o resultado original | stdin traz `result` |
| Matriz de `2026-12-23`: Claude `post.tool` sem `TRF`; Antigravity sem `session.start` e `post.tool` só `OBS` | ambos provados |

## Desvios do plano, com evidência

| Desvio | Evidência |
| :--- | :--- |
| Claude não usa `command`+`args` puro (plano §3) | CAPTURE Copilot, "Convivência" |
| Args extras `--root`, `--event`, `--enforce` em `hook run`; `--root`, `--workspace`, `--project`, `--role` em `host` | Payload camelCase do Copilot não nomeia o evento; `cwd` do processo varia (Antigravity usa `.agents`) |
| Codex `post.tool` anuncia `INJ`, não `TRF` | CAPTURE Codex: `block` aparece como `Script failed` |
| Codex: prova de restauração de 25k+ tokens não se aplica | 150 045 bytes produzidos, 40 110 entregues ao hook |
| Antigravity: `PreToolUse` só com `--enforce` | Contrato de `PreToolUse` na documentação local |
| Antigravity: sem checkpoint; reinjeção heurística não anunciada | CAPTURE Antigravity, "Compactação" |
| Entrada do Claude leva `powershell`/`bash` = `exit 0` | Sem isso o Copilot executa `node` sem argumentos e nega ferramentas no mesmo repositório |
| Copilot: sem reinjeção no mesmo turno; continuidade provada com stub | `sessionStart` não volta após compactar; 1 chamada real bem-sucedida em 3 |
| Teto de 3 chamadas por host (plano diz 10) | Ordem do usuário |
