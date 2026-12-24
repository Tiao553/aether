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
| Chunk 2 Piloto Claude Code | PENDING | | |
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

## Observações de ambiente

- `~/.codex/config.toml` mudou às 14:41:00 de 2026-12-24, antes de qualquer execução de host deste round (app do Codex aberto na máquina). Os arquivos de hooks não mudaram.
- `git status` interrompido por timeout podia deixar `.git/index.lock`: corrigido no chunk 0 (`REQ-555`).
