# BUILD REPORT: R5 Harness Adapters

> Estado oficial do round. Atualizado pelo orquestrador a cada fase e chunk.

| Atributo | Valor |
| :--- | :--- |
| **Feature** | `R5-HARNESS-ADAPTERS` |
| **Branch** | `r5-harness-adapters` |
| **DEFINE** | `DEFINE_R5_HARNESS_ADAPTERS.md` (55 requisitos, 55 ATs) |
| **DESIGN** | `DESIGN_R5_HARNESS_ADAPTERS.md` (`ADR-006`) |
| **Teto de chamadas headless** | 3 por host em cada E2E completo (limite do usuário; o plano dizia 10) |

## Fases e chunks

| Etapa | Status | Prova | Commit |
| :--- | :--- | :--- | :--- |
| Baseline | PASS | `npm run verify` exit 0, 36 arquivos, 150 testes | `2e159c1` + docs `7a4036a` |
| Fase 1 Define | PASS | Clarity 14/15; 55 REQ e 55 AT conferidos por script | `f1780df` |
| Fase 2 Captura | PASS | 4 hosts, no máximo 3 chamadas cada | `6a86faf` |
| Fase 2 Design | PASS | Checagem de cobertura e de donos sem falha | ver `git log` |
| Chunk 0 Higiene | PASS | `npm run verify` exit 0, 37 arquivos, 168 testes; AT-548..555. Limite: com `--comparative` os avisos de seed não aparecem (contrato congelado) | ver `git log` |
| Chunk 1 Núcleo | PASS | `npm run verify` exit 0, 43 arquivos, 280 testes, 15 contratos; `git diff 7a4036a -- contracts/` vazio nos 14 antigos; código revisado pelo orquestrador. Provas parciais a completar: AT-519 (lock de outro processo), AT-540 (não lista processos), AT-523 (depende dos adapters) | ver `git log` |
| Chunk 2 Piloto Claude Code | PASS | E2E nativo no Claude Code 2.1.358: execução 1 `FAIL`, 2 `PASS`, 3 `PASS` já com as correções da revisão (3 chamadas cada). `npm run verify` exit 0, 46 arquivos, 383 testes | ver `git log` |
| Chunk 3 Codex, Copilot, Antigravity | PASS | E2E nativo `PASS` nos 3 hosts (tabela abaixo). `npm run verify` exit 0, 52 arquivos, 567 testes | ver `git log` |
| Chunk 4 Convivência | PASS | 14 testes em `host-coexistence.test.ts`, com processos reais do `dist/cli/bin.js`; 6 mutações numa cópia do pacote fizeram os testes falhar. Nenhum defeito em `src/` | ver `git log` |
| Chunk 5 Entrega | PASS | `npm run verify` exit 0, 55 arquivos, 601 testes; `npm run verify:pack` exit 0, 15/15 grupos; `--install-proof` PASS nos 4 hosts | ver `git log` |
| Fase 3.5 Validate | PASS | Rodada 1 (`01a24c5`): `BLOCKED`, 79,70. Rodada 2 (`7e7b6d7`): `CONDITIONAL`, 95,23 nas cinco dimensões, todas acima de 90, 26 achados anteriores fechados, 2 MEDIUM e 12 LOW novos. Rodada 3, a última (`33d8397`): `CONDITIONAL`, 96,58, todas as dimensões >= 94, 1 MEDIUM (DEL-R5-18) e 7 LOW abertos. Parada pela seção 8 do GOAL. Conferência extra autorizada pelo usuário (`d42f2db`): `PASS`, 96,48 | `VALIDATION_REPORT_R5_HARNESS_ADAPTERS.md` |
| Fase 4 Ship | PASS | Versão `0.6.0`, artefatos em `.agents/sdd/archive/R5-HARNESS-ADAPTERS/`, `SHIPPED_2026-12-24.md`. Commit, merge e tags são do orquestrador; as saídas dos gates no commit final são mostradas na conversa | ver `git log` |

## Parada: validação não passou em 3 rodadas (histórico)

- **Regra:** seção 8 do GOAL. Estado do goal: `BLOCKED`. Nenhum merge, tag ou arquivamento foi feito; `master` continua sem o R5.
- **O que falta:** só o DEL-R5-18 (MEDIUM). O procedimento de projeto movido (RUNBOOK §6 e guia) manda `uninstall` + `install`; o `project_id` padrão vem do caminho, então muda. A injeção para sem aviso e, com `--enforce`, toda ferramenta é negada. Reproduzido pela DeliveryCrew, pela CouncilCrew e pelo orquestrador (`orig-7d722c5c` -> `renamed-17cd0f08`).
- **Contorno que já existe:** `install` com `--workspace`, `--project` e `--role` iguais aos do `scope` antigo.
- **Gates em `33d8397`:** `verify` exit 0 (61 arquivos, 750 testes, nenhum pulado), `verify:pack` exit 0 (15/15), `e2e:hosts` exit 0 (4 hosts `PASS`), digests globais iguais.
- **Decisão do usuário:** (1) autorizar a correção e uma conferência extra, restrita ao DEL-R5-18, ou (2) aceitar o DEL-R5-18 como pendência e liberar a Fase 4.
- **Resposta do usuário:** opção 1 (`corrige`). A correção está em "Correção pós-rodada 3 (DEL-R5-18)"; o goal foi retomado.

## Itens herdados do R3

| Item | Situação |
| :--- | :--- |
| `SPEC-02`, `CODE-R3-02`, `CODE-R3-04` | Chunk 0 |
| `DEL-R3-02` | Irrecuperável: só existe o texto genérico no `SHIPPED` do R3. Buscas listadas no DEFINE. Não declarado como corrigido |
| `DEL-R3-03` | Irrecuperável: mesma situação e mesmas buscas |
| `DEL-R3-05` | Irrecuperável: mesma situação e mesmas buscas |

## Desvios aceitos pelo orquestrador

1. Antigravity: `PreToolUse` só é instalado com `--enforce`, porque a documentação local diz que a decisão padrão é `allow`.
2. Codex: `post.tool` injeta ponteiro em vez de trocar a saída, porque a troca aparece ao modelo como `Script failed`.
3. Argumentos aditivos `--root`, `--event` e `--enforce` em `hook run`; `--root`, `--workspace`, `--project` e `--role` em `host`.
4. Continuidade do Copilot provada no host real com provedor stub local, rotulada como tal.
5. Entrada do Claude Code leva `powershell` e `bash` com no-op: sem isso o Copilot executa `node` sem argumentos e nega ferramentas no mesmo repositório.
6. Em `pre.model` o Aether só observa em todos os hosts (decisão fechada no GOAL, rodada 1).
7. Codex no Windows: o comando nomeia o `node.exe` por caminho absoluto, com as aspas depois da unidade (`C:\"Program Files\nodejs\node.exe"`). A forma nova passou no E2E nativo do Codex em `7e7b6d7`. O comando de restore no ponteiro continua com `node` por nome.
8. `writeFile` e `preserveMode` seguem injetados pela CLI (`writeFileAtomicSync`); a porta `host-files.ts` os declara, sem segunda implementação da escrita atômica.
9. O `hook run` não recusa manifesto cuja raiz não bate com a do `--root`. Num projeto movido sem editar o comando ele já responde `no_root`; recusar só mudaria o caso de quem corrigiu o `--root` à mão, que hoje segue com o bloqueio e passaria a falhar aberto.
10. Antigravity 1.6.4: os `*.stdout.json` são reconstruídos do efeito que o host registrou (o gravador só vê o `stdin`); `read_file`, `background` e `Stop.error` só têm captura da 1.5.32. O cenário foi rodado por `scripts/e2e/antigravity.mjs`, porque `e2e-hosts.mjs --host antigravity` também roda o piloto do Claude.

## E2E do piloto (Claude Code 2.1.358)

- Execução 1, `FAIL`: a verificação "PreCompact não escreveu no stdout" esperava um `hook_response` que o host não emite no `stream-json`. O log bruto já mostrava `PreCompact [...] completed successfully`, sem saída. A verificação passou a ler esse relato do host e rejeita qualquer saída. Nenhum código do Aether mudou por causa disso.
- Execução 2, `PASS`: injeção de `N1`, ferramenta executada sem `--enforce` e negada com ele, saída de 134.223 bytes (cerca de 29,6 mil tokens) trocada e restaurada com SHA-256 igual ao do emissor, checkpoint na compactação, restore e reinjeção com `N2`.
- No E2E, `UserPromptSubmit` rodou sem delta a injetar; a injeção nele vem da captura nativa do design. `Read` com troca de saída vem da captura e de teste.
- Não provado: `clear`, `fork`, compactação automática, sessão interativa, `deny` sob `bypassPermissions`, escopo `user` no host real, Linux.

## Revisão independente do núcleo e do piloto

Revisor Sonnet que não escreveu o código: 1 HIGH, 6 MEDIUM, 7 LOW. Os 14 foram corrigidos; os testes novos, rodados sobre o commit anterior, dão 32 falhas.

| Achado | Correção |
| :--- | :--- |
| F1 HIGH: a saída do comando de restore era reduzida de novo | `output restore` só é observado; o texto entregue aponta o blob original para leitura em partes. Provado no host real |
| F2 MEDIUM: host atualizado depois do install continuava negando e trocando | Versão lida no hook (`AI_AGENT` no Claude; identidade do binário no manifesto para os demais). Versão não provada nunca nega e recebe ponteiro |
| F3, F4 MEDIUM: estado e manifesto podiam ir para o Git | `.aether/.gitignore` garantido por `hook run` e `install`, só acrescentando linhas |
| F5 MEDIUM: leitura externa falha apagava o caminho nativo | Vira ponteiro, sem substituir |
| F6 MEDIUM: latência só em `session.start` | Todos os eventos instalados |
| F7 MEDIUM: claim preso após o prazo descartava a reentrega | Claim devolvido |
| F8 a F14 LOW | Corrigidos |

## Observações de ambiente

- `AT-309` (`tests/negative/ctx-security-and-freshness.test.ts`) estoura 5 s de forma intermitente quando a suíte roda com paralelismo máximo. Já ocorria antes do R5. Tratar no chunk 5 sem subir o limite.

- `~/.codex/config.toml` mudou às 14:41:00 de 2026-12-24, antes de qualquer execução de host deste round (app do Codex aberto na máquina). Os arquivos de hooks não mudaram.
- `git status` interrompido por timeout podia deixar `.git/index.lock`: corrigido no chunk 0 (`REQ-555`).
- `~/.claude/settings.json` mudou às 15:02:11 de 2026-12-24: é o comando `/autocompact 320k` do usuário, registrado no mesmo segundo na sessão. A seção de hooks não tem entrada do Aether. Os digests são iguais antes e depois de cada E2E.

## Chunk 3: expansão

| Host | Versão | Execuções completas | Resultado |
| :--- | :--- | :--- | :--- |
| Codex | `0.172.0` | 1 (3 chamadas) | `PASS`. `post.tool` por ponteiro; `original_complete=false`, porque o host corta a saída antes do hook |
| Copilot | `1.0.129` | 2 (2 chamadas cada) | Execução 1 `INCONCLUSIVE` (o modelo se recusou a rodar os scripts); execução 2 `PASS` após explicar os scripts no prompt. Compactação e reinjeção só com `host-stub` |
| Antigravity | `1.6.4` | 2 (3 chamadas cada) | Execução 1 `FAIL` em uma checagem: sem `--dangerously-skip-permissions` a ferramenta rodou. O teste não controlava o modo Auto do headless (causa provável, não provada). Execução 2 `PASS` com sessão `strict` e regra `ask`: o hook respondeu `{}` e o host recusou por falta de permissão. O adapter não mudou a resposta entre as duas |

- **Chamadas fora do E2E:** o agente do Antigravity fez 3 chamadas acidentais. Ele sondou `-p /hooks`, `/permissions` e `/config`, que deveriam responder sem modelo; o Git Bash converteu os argumentos em caminhos e o `agy` os tratou como prompts. Rodaram em projeto temporário, em modo `strict`.
- **`agy` se atualizou sozinho** de `1.5.32` (captura) para `1.6.4` durante o round. A versão provada é a do E2E.
- **Copilot acima de 20 KiB:** o próprio host já entrega ao modelo um aviso de cerca de 1 KB. Uma troca do Aether seria maior, então o original é guardado e só o ponteiro é somado. Sem economia declarada nessa faixa.
- **Copilot, versão no hook:** `COPILOT_CLI_BINARY_VERSION` é a do executável lançador (`1.0.117` em sessão `1.0.129`). O adapter lê o diretório do pacote em `COPILOT_CLI_RESOLVED_DIST_DIR`. DESIGN corrigido.

## E2E dos 4 hosts (`npm run e2e:hosts`)

- **Execução 1**, commit `1ef4409`, exit `1`: Claude Code, Codex e Antigravity `PASS` com 32/32 checagens cada. Copilot `INCONCLUSIVE`: o modelo se recusou a rodar os scripts da chamada 1, porque o prompt o proibia de lê-los antes. As etapas com stub e a chamada 2 passaram. Digests globais iguais e nenhum hook do Aether no repositório.
- **Correção:** o cenário do Copilot passa a usar scripts legíveis, com o valor secreto gerado na execução, e o modelo pode inspecioná-los. Nenhuma checagem foi relaxada.
- `~/.codex/config.toml` mudou às 17:00:56, antes desta execução, no mesmo intervalo em que o app do Codex aberto na máquina gravava o próprio estado. O arquivo não cita projeto temporário do Aether. `~/.codex/hooks.json` não mudou.
- **Execução 2**, commit `3f19df8`, exit `1`: Claude Code 32/32, Codex 32/32 e Copilot 48/48 `PASS`. Antigravity `INCONCLUSIVE`: na chamada 3 o modelo escreveu a linha pedida e encerrou o turno sem chamar a ferramenta. O prompt passou a pedir o comando primeiro; as checagens não mudaram. Repetido só o cenário do Antigravity (3 chamadas): `PASS` nas 3.
- **Execução 3**, commit `126d604`, exit `1`: Claude Code 32/32, Copilot 48/48 e Antigravity 32/32 `PASS`. Codex `FAIL` em 4 das 32 checagens, todas da compactação: o modelo limitou a saída do primeiro comando da chamada 3, o contexto não chegou ao limite de 18.000 tokens e o host não compactou (nenhum `PreCompact` na telemetria). A chamada 1 já pedia para não usar `max_output_tokens`; a chamada 3 passou a pedir também. As checagens não mudaram. O novo comando do hook, com caminho completo do `node`, funcionou no host real.
- **Execução 4**, commit `7e7b6d7`, exit `0`: os 4 hosts `PASS` na mesma execução (Claude Code 32/32, Codex 32/32, Copilot 48/48, Antigravity 32/32), até 3 chamadas por host, digests globais iguais.
- **Limite do método:** os cenários dependem de o modelo executar o que foi pedido. Uma execução `INCONCLUSIVE` por escolha do modelo não prova nem desmente o adapter.

## Correções da rodada 1

Itens do `ROADMAP_R5_HARNESS_ADAPTERS.md`. Os itens 1 a 21 e 24 entraram em `665d3d1`; 22, 23, a semântica final do item 4 e o risco do `node` no comando vieram depois. `U` = `tests/unit/hook-remediation.test.ts`; `I` = `tests/integration/host-hook-remediation.test.ts`; `R` = `tests/unit/host-install-remediation.test.ts`.

| Item | Achado | Correção | Teste |
| :--- | :--- | :--- | :--- |
| 1 | DEL-R5-01 | Nenhum binário vem do diretório atual (`safe-exec.ts`; `host-process.ts`, `git`, `rg`) | I "item 1" |
| 2 | DEL-R5-02 | Qualquer par de separadores é UNC; guarda reaplicada após `resolve`, contenção léxica antes de `fs` | U "item 2" |
| 3 | CODE-R5-01 | Arquivo de provider quebrado é ignorado e nomeado; não desliga o `--enforce` | U "item 3" |
| 4 | DEL-R5-05 | `enforce_active` reflete o que o hook faria: falso sem autorização legível e válida; verdadeiro também com autorização só de outro escopo (o hook nega tudo), com `authorization_out_of_scope` | R "item 4" |
| 5 | DEL-R5-03 | Erro de JSON informa arquivo e posição, nunca conteúdo | U "item 5"; R "item 5"; `json-edit.test.ts` |
| 6 | DEL-R5-07 | Escopo de projeto no home é recusado | R "item 6" |
| 7 | DEL-R5-06 | Manifesto só é aceito com caminhos absolutos, raiz e alvo iguais e fora do Git | R "item 7" |
| 8 | SPEC-R5-02 | `pre.model` só observa | `hook-run.test.ts` (AT-533); `host-antigravity.test.ts` |
| 9 | SPEC-R5-01 | `status` por host, sem um derrubar os outros | R "item 9" |
| 10 | SPEC-R5-04 | `proven_versions` e `unverified_host_version` | R "item 10" |
| 11 | CODE-R5-03 | `omitted:` só para o que não cabe sozinho | U "item 11" |
| 12 | CODE-R5-05 | `plan` compara com o arquivo atual | R "item 12" |
| 13 | DEL-R5-08 | `enforce_removed`; RUNBOOK §5 | R "item 13" |
| 14 | SPEC-R5-03 | Exemplo do guia com data distante | U "item 14" |
| 15 | SPEC-R5-05 | Falha de instalação de usuário vai para telemetria | I "item 15" |
| 16 | CODE-R5-06 | Marcador só na seção de hooks | R "item 16" |
| 17 | CODE-R5-07/08 | Lock com token; `uninstall` relê antes de gravar | R "item 17" |
| 18 | DEL-R5-12 | `install` traz `enforce_active` | R "item 18" |
| 19 | DEL-R5-09 | Projeto movido: remove entradas reconhecidas | R "item 19" |
| 20 | DEL-R5-10 | Payload com mais de 200 000 valores responde neutro | I "item 20" |
| 21 | DEL-R5-11 | Aviso sobre providers e banco de um clone | U "item 21" |
| 22 | SPEC-R5-06, CODE-R5-12 | E2E grava o `stdin` bruto por hook de terceiro; fixtures 1.6.4; matriz cita a versão provada | `host-antigravity.test.ts` (duas versões); `host-matrix.test.ts` (falhou antes da matriz mudar) |
| 23 | CODE-R5-09/10 | Tipos no domínio; porta `HostFiles` (sem `node:fs` em `hook-run`/`host-install`); um leitor de manifesto; helpers comuns | `architecture.test.ts` (2 de 3 casos falham em `c760a82`) |
| 24 | CODE-R5-11 | `consumeNote` e disputa entre duas conexões cobertos | U "item 24" (mutantes falham) |
| extra | ressalva do item 1 | Codex no Windows usa `node` por caminho absoluto; risco residual do comando de restore em `docs/reference/security.md` | `host-codex.test.ts` (PowerShell e cmd reais com `node.exe` plantado); `integration/host-codex.test.ts` |

- **Vermelho antes** (itens 1 a 21 e 24, contra `c760a82`): lado do instalador 42 falhas e 20 passando; lado do hook 26 falhas e 68 passando.
- **E2E do Antigravity 1.6.4** depois das correções: 2 execuções, ambas `PASS`, 3 chamadas cada; digests globais iguais.
- **Depois:** `typecheck` e `build` limpos; `npx vitest run` com 59 arquivos, 692 testes passando e 2 pulados (casos `read_file` e `background`, sem captura na 1.6.4).
- **Latência a frio do `hook run`** (40 execuções alternadas de cada lado, duas medições, base `665d3d1`): `session.start` 290 → 289 e 274 → 269 ms; `pre.tool` 256 → 257 e 239 → 237 ms.
- **Não refeito:** `verify`, `verify:pack`, E2E nativo de Claude Code, Codex e Copilot.


## Correções da rodada 2

Os 14 achados da rodada 2 (`ROADMAP_R5_HARNESS_ADAPTERS.md`). `N` = `tests/unit/r5-round2.test.ts`; `M` = `tests/integration/host-enforce-mirror.test.ts`.

| Item | Achado | Correção | Teste |
| :--- | :--- | :--- | :--- |
| 1 | CODE-R5-13 | Supressão de `removed:` e campo `partial` apagados (`hook-run.ts`) | N "CODE-R5-13"; `hook-remediation.test.ts` "item 3" segue verde |
| 2 | DEL-R5-13 | `trust = pending` dá `enforce_active: false` e `enforce_pending_trust`, no `status` e no `install` (sonda depois da escrita, fora do lock, falha não derruba); `UNKNOWN` avisa `enforce_trust_unverified` | N "DEL-R5-13" |
| 3 | DEL-R5-14 | Com `.git` acima, git ausente ou exit diferente de 0/1 recusa o manifesto; `/proc/` recusado; `uninstall` só remove comandos de hook do Aether e só regrava a cópia guardada se ela for o mesmo JSON que o arquivo sem eles | N "DEL-R5-14"; byte a byte nos 4 hosts |
| 4 | DEL-R5-15 | `contracts validate` informa só a posição do erro de JSON | M "never repeats the content" |
| 5 | SPEC-R5-07 | `GIT_OPTIONAL_LOCKS=0` na consulta do manifesto | N "SPEC-R5-07" |
| 6 | DEL-R5-17 | Autorizações lidas acima de 100 arquivos (as de nome `authorization` primeiro; o excedente por até 500 ms); admissão mantém o teto; `provider_files_over_limit` | N "DEL-R5-17" |
| 7 | CODE-R5-14 | `ENOENT`/`EPERM`/`EACCES` no lock viram "ocupado"; claim velho é removido numa chamada e tomado na seguinte | N "CODE-R5-14 and 16" |
| 8 | CODE-R5-15 | Item gigante sozinho é anunciado uma vez; remoções que não cabem viram `removed: N item(s)` | N "CODE-R5-15" (inclui propriedade com `fast-check`, 300 execuções); `hook-run.test.ts` AT-525 atualizado: fixava o silêncio |
| 9 | SPEC-R5-09 | `enforce_active` usa `hookHostVersion`, a mesma regra do hook | M "SPEC-R5-09" (4 hosts x 7 cenários, status contra o hook do `dist`) |
| 10 | SPEC-R5-08 | Troubleshooting cobre `root mismatch` e os avisos novos | N "documents" |
| 11 | DEL-R5-16 | RUNBOOK §3 com as razões que faltavam e `--schema` | N "documents"; M "runs as written" |
| 12 | SPEC-R5-10 | DESIGN `status` lista `proven_versions` e `UNKNOWN` | N "documents" |
| 13 | CODE-R5-16 | Três testes; os três mutantes falham em cópia | N "CODE-R5-13", "CODE-R5-16", "another takeover holds the claim" |
| 14 | CODE-R5-17 | Um leitor em `adapters/fixture-providers/` com política de erro; consulta ao Git em `adapters/hosts/shared/git-tracking.ts` | N "CODE-R5-17" |

- **Vermelho antes** (contra `7e7b6d7`): 26 falhas e 74 passando nos três arquivos de teste. Os casos (a) e (c) do CODE-R5-16 passam lá, por serem lacuna de teste; falham com o mutante.
- **Depois:** `typecheck` e `build` limpos; `npx vitest run` com 61 arquivos e 750 testes, todos passando, nenhum pulado.
- **Lock sob disputa:** 150 rodadas de 6 processos sobre lock órfão (metade com claim órfão): 0 sobreposições, 0 erros crus.
- **Não refeito:** `verify`, `verify:pack`, `e2e:hosts`; nenhum host real.

## Correção pós-rodada 3 (DEL-R5-18)

Autorizada pelo usuário, com uma conferência extra restrita a este achado (fora do limite de 3 rodadas). `T` = `tests/integration/host-moved-project.test.ts`.

- **Correção (`host-install.ts`):** o relatório do `uninstall` traz `scope`, `enforce` e `reinstall_with`; o erro de projeto movido sem entrada reconhecida repete as flags; `plan` e `install` mandam rodar `uninstall` antes. Exit codes iguais. Guia, `cli.md`, RUNBOOK §6 e §8 e DESIGN atualizados.
- **Aviso em campo próprio:** as flags saem em `reinstall_with`, não como item de `warnings`, cuja lista exata é fixada em `host-install-remediation.test.ts`.
- **Manifesto movido hostil:** o schema aceita qualquer string não vazia no escopo; o que não passa em `SCOPE_ID_RE` fica fora do relatório e da mensagem (T "never repeats").
- **Vermelho antes** (`src` de `f4e819c` em cópia): 38 dos 41 testes de T falham (os 3 de documentação passam com os documentos novos; com os de `f4e819c` falham os 41).
- **Depois:** `typecheck` e `build` limpos; `npx vitest run` com 62 arquivos e 791 testes, todos passando.
- **Não refeito:** `verify`, `verify:pack`, `e2e:hosts`; nenhum host real.

## Rastreabilidade AT -> prova

Gerada por script a partir das citações nos testes (primeira linha de cada arquivo). `host-harness.ts` roda para os 4 hosts por `tests/integration/host-<host>.test.ts`.

| AT | Testes | E2E nativo |
| :--- | :--- | :--- |
| AT-501 | `host-install.test.ts:126` | — |
| AT-502 | `host-harness.ts:308`, `host-install.test.ts:164` | — |
| AT-503 | `host-antigravity.test.ts:177`, `host-claude.test.ts:168`, `host-codex.test.ts:203`, `host-copilot.test.ts:155`, `host-harness.ts:315`, `host-install.test.ts:174` | — |
| AT-504 | `host-harness.ts:323`, `host-install.test.ts:188`, `json-edit.test.ts:36` | — |
| AT-505 | `host-harness.ts:333`, `host-install.test.ts:196`, `json-edit.test.ts:36` | — |
| AT-506 | `host-harness.ts:352`, `host-install.test.ts:223`, `json-edit.test.ts:36` | — |
| AT-507 | `host-antigravity.test.ts:193`, `host-claude.test.ts:180`, `host-codex.test.ts:239`, `host-copilot.test.ts:272`, `host-install.test.ts:249` | — |
| AT-508 | `host-harness.ts:399`, `host-install.test.ts:301` | — |
| AT-509 | `r3-schemas.test.ts:38`, `r5-schemas.test.ts:35`, `schemas.test.ts:41` | — |
| AT-510 | `host-harness.ts:374`, `host-install.test.ts:320` | — |
| AT-511 | `host-harness.ts:384`, `host-install.test.ts:342` | — |
| AT-512 | `host-harness.ts:364`, `host-install.test.ts:363`, `json-edit.test.ts:36` | — |
| AT-513 | `host-install.test.ts:393` | — |
| AT-514 | `host-install.test.ts:431` | — |
| AT-515 | `hook-entry.test.ts:165`, `host-antigravity.test.ts:205`, `host-claude.test.ts:192`, `host-codex.test.ts:225`, `host-copilot.test.ts:163` | — |
| AT-516 | `hook-entry.test.ts:171` | — |
| AT-517 | `hook-entry.test.ts:179` | — |
| AT-518 | `hook-entry.test.ts:188` | — |
| AT-519 | `hook-entry.test.ts:341`, `hook-run.test.ts:579`, `host-coexistence.test.ts:619` | — |
| AT-520 | `hook-run.test.ts:267` | — |
| AT-521 | `hook-entry.test.ts:212` | — |
| AT-522 | `hook-entry.test.ts:386`, `host-antigravity.test.ts:205`, `host-claude.test.ts:192`, `host-codex.test.ts:225` | — |
| AT-523 | `host-antigravity.test.ts:50`, `host-claude.test.ts:33`, `host-codex.test.ts:39`, `host-copilot.test.ts:42` | — |
| AT-524 | `hook-run.test.ts:165` | — |
| AT-525 | `hook-run.test.ts:165`, `host-copilot.test.ts:175` | sim |
| AT-526 | `hook-run.test.ts:165` | — |
| AT-527 | `hook-run.test.ts:283`, `host-claude.test.ts:215`, `host-codex.test.ts:266`, `host-copilot.test.ts:184` | sim |
| AT-528 | `hook-run.test.ts:283`, `host-antigravity.test.ts:239`, `host-claude.test.ts:226`, `host-codex.test.ts:277`, `host-copilot.test.ts:191` | sim |
| AT-529 | `hook-run.test.ts:378`, `host-antigravity.test.ts:251`, `host-claude.test.ts:256`, `host-codex.test.ts:299`, `host-copilot.test.ts:221` | sim |
| AT-530 | `hook-run.test.ts:378`, `host-antigravity.test.ts:137`, `host-claude.test.ts:105`, `host-codex.test.ts:104`, `host-copilot.test.ts:122` | — |
| AT-531 | `hook-run.test.ts:501`, `host-claude.test.ts:354`, `host-codex.test.ts:319`, `host-copilot.test.ts:245` | — |
| AT-532 | `hook-run.test.ts:501`, `host-claude.test.ts:354`, `host-codex.test.ts:319`, `host-copilot.test.ts:245` | Copilot só `host-stub`; Antigravity `N/D` |
| AT-533 | `hook-run.test.ts:501`, `host-antigravity.test.ts:226`, `host-claude.test.ts:139`, `host-codex.test.ts:134` | — |
| AT-534 | `host-coexistence.test.ts:378` | Copilot com Claude instalado, no host real |
| AT-535 | `hook-entry.test.ts:411`, `hook-run.test.ts:579`, `host-antigravity.test.ts:280`, `host-claude.test.ts:366`, `host-codex.test.ts:333`, `host-coexistence.test.ts:529`, `host-copilot.test.ts:259` | — |
| AT-536 | `hook-run.test.ts:579`, `host-coexistence.test.ts:662` | — |
| AT-537 | `hook-entry.test.ts:443`, `hook-run.test.ts:458`, `host-fixtures.test.ts:24` | — |
| AT-538 | `hook-run.test.ts:681` | — |
| AT-539 | `host-harness.ts:45` | — |
| AT-540 | `hook-entry.test.ts:361`, `host-coexistence.test.ts:818` | — |
| AT-541 | `host-matrix.test.ts:2` | — |
| AT-542 | `e2e-hosts.test.ts:130` | sim |
| AT-543 | `e2e-hosts.test.ts:177`, `e2e-lib.test.ts:91` | — |
| AT-544 | `e2e-hosts.test.ts:189`, `e2e-lib.test.ts:118` | — |
| AT-545 | `e2e-hosts.test.ts:210` | ordem dos commits `288f999` (piloto) e `de22c8b` (expansão) |
| AT-546 | `e2e-hosts.test.ts:210`, `e2e-lib.test.ts:186` | sim |
| AT-547 | `host-matrix.test.ts:3` | — |
| AT-548 | `r5-hygiene.test.ts:49` | — |
| AT-549 | `r5-hygiene.test.ts:77` | — |
| AT-550 | `r5-hygiene.test.ts:119` | — |
| AT-551 | `r5-hygiene.test.ts:176` | — |
| AT-552 | `r5-hygiene.test.ts:177` | — |
| AT-553 | `r5-hygiene.test.ts:178` | — |
| AT-554 | `cli.test.ts:66`, `r5-hygiene.test.ts:193` | — |
| AT-555 | `r5-hygiene.test.ts:223` | — |
