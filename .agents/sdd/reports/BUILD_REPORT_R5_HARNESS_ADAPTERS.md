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
| Fase 3.5 Validate | PENDING | | |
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
