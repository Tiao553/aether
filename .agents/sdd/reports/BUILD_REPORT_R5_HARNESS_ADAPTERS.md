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
| Chunk 3 Codex, Copilot, Antigravity | PENDING | | |
| Chunk 4 Convivência | PENDING | | |
| Chunk 5 Entrega | PENDING | | |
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
