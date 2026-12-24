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
| Fase 3.5 Validate | EM CURSO | Rodada 1 (`01a24c5`): `BLOCKED`, 79,70 nas cinco dimensões, 1 CRITICAL, 1 HIGH, 12 MEDIUM, 12 LOW. Correções em `ROADMAP_R5_HARNESS_ADAPTERS.md` | `VALIDATION_REPORT_R5_HARNESS_ADAPTERS.md` |
| Fase 4 Ship | PENDING | | |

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
- **Limite do método:** os cenários dependem de o modelo executar o que foi pedido. Uma execução `INCONCLUSIVE` por escolha do modelo não prova nem desmente o adapter.

## Rastreabilidade AT -> prova

Gerada por script a partir das citações nos testes (primeira linha de cada arquivo). `host-harness.ts` roda para os 4 hosts por `tests/integration/host-<host>.test.ts`.

| AT | Testes | E2E nativo |
| :--- | :--- | :--- |
| AT-501 | `host-install.test.ts:126` | — |
| AT-502 | `host-harness.ts:308`, `host-install.test.ts:164` | — |
| AT-503 | `host-harness.ts:315`, `host-antigravity.test.ts:177`, `host-claude.test.ts:168`, `host-codex.test.ts:203`, `host-copilot.test.ts:155`, `host-install.test.ts:174` | — |
| AT-504 | `host-harness.ts:323`, `host-install.test.ts:188`, `json-edit.test.ts:36` | — |
| AT-505 | `host-harness.ts:333`, `host-install.test.ts:196`, `json-edit.test.ts:36` | — |
| AT-506 | `host-harness.ts:352`, `host-install.test.ts:223`, `json-edit.test.ts:36` | — |
| AT-507 | `host-antigravity.test.ts:193`, `host-claude.test.ts:180`, `host-codex.test.ts:236`, `host-copilot.test.ts:272`, `host-copilot.test.ts:253`, `host-install.test.ts:249` | — |
| AT-508 | `host-harness.ts:399`, `host-install.test.ts:285` | — |
| AT-509 | `r3-schemas.test.ts:38`, `r5-schemas.test.ts:35`, `schemas.test.ts:41` | — |
| AT-510 | `host-harness.ts:374`, `host-install.test.ts:304` | — |
| AT-511 | `host-harness.ts:384`, `host-install.test.ts:326` | — |
| AT-512 | `host-harness.ts:364`, `host-install.test.ts:347`, `json-edit.test.ts:36` | — |
| AT-513 | `host-install.test.ts:377` | — |
| AT-514 | `host-install.test.ts:415` | — |
| AT-515 | `hook-entry.test.ts:165`, `host-antigravity.test.ts:205`, `host-claude.test.ts:192`, `host-codex.test.ts:222`, `host-copilot.test.ts:163` | — |
| AT-516 | `hook-entry.test.ts:171` | — |
| AT-517 | `hook-entry.test.ts:179` | — |
| AT-518 | `hook-entry.test.ts:188` | — |
| AT-519 | `hook-entry.test.ts:341`, `host-coexistence.test.ts:619`, `hook-run.test.ts:571` | — |
| AT-520 | `hook-run.test.ts:264` | — |
| AT-521 | `hook-entry.test.ts:212` | — |
| AT-522 | `hook-entry.test.ts:386`, `host-antigravity.test.ts:205`, `host-claude.test.ts:192`, `host-codex.test.ts:222` | — |
| AT-523 | `host-antigravity.test.ts:43`, `host-claude.test.ts:33`, `host-codex.test.ts:38`, `host-copilot.test.ts:42` | — |
| AT-524 | `hook-run.test.ts:164` | — |
| AT-525 | `host-copilot.test.ts:175`, `hook-run.test.ts:164` | sim |
| AT-526 | `hook-run.test.ts:164` | — |
| AT-527 | `host-claude.test.ts:215`, `host-codex.test.ts:263`, `host-copilot.test.ts:184`, `hook-run.test.ts:280` | sim |
| AT-528 | `host-antigravity.test.ts:237`, `host-claude.test.ts:226`, `host-codex.test.ts:274`, `host-copilot.test.ts:191`, `hook-run.test.ts:280`, `host-antigravity.test.ts:205`, `host-claude.test.ts:139`, `host-codex.test.ts:133` | sim |
| AT-529 | `host-antigravity.test.ts:249`, `host-claude.test.ts:256`, `host-codex.test.ts:296`, `host-copilot.test.ts:221`, `hook-run.test.ts:375`, `host-antigravity.test.ts:123`, `host-claude.test.ts:105`, `host-codex.test.ts:103`, `host-copilot.test.ts:122` | sim |
| AT-530 | `hook-run.test.ts:375`, `host-antigravity.test.ts:123`, `host-claude.test.ts:105`, `host-codex.test.ts:103`, `host-copilot.test.ts:122` | — |
| AT-531 | `host-claude.test.ts:354`, `host-codex.test.ts:316`, `host-copilot.test.ts:245`, `hook-run.test.ts:499` | — |
| AT-532 | `host-claude.test.ts:354`, `host-codex.test.ts:316`, `host-copilot.test.ts:245`, `hook-run.test.ts:499` | Copilot só `host-stub`; Antigravity `N/D` |
| AT-533 | `hook-run.test.ts:499`, `host-antigravity.test.ts:205`, `host-claude.test.ts:139`, `host-codex.test.ts:133` | — |
| AT-534 | `host-coexistence.test.ts:378` | Copilot com Claude instalado, no host real |
| AT-535 | `hook-entry.test.ts:411`, `host-antigravity.test.ts:278`, `host-claude.test.ts:366`, `host-codex.test.ts:330`, `host-coexistence.test.ts:529`, `host-copilot.test.ts:259`, `hook-run.test.ts:571` | — |
| AT-536 | `host-coexistence.test.ts:662`, `hook-run.test.ts:571` | — |
| AT-537 | `hook-entry.test.ts:443`, `hook-run.test.ts:456`, `host-fixtures.test.ts:24` | — |
| AT-538 | `hook-run.test.ts:673` | — |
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
