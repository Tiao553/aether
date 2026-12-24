# ROADMAP: R5-HARNESS-ADAPTERS Remediation

## Document Control

| Attribute | Value |
|-----------|-------|
| Feature | R5-HARNESS-ADAPTERS |
| Generated At | 2026-12-24 |
| Current Score | 79,70/100 (cinco dimensões); 80,40 (três crews) |
| Target Score | 5 dimensões >= 90 |
| Current Verdict | BLOCKED |
| Related Validation | `VALIDATION_REPORT_R5_HARNESS_ADAPTERS.md` |

## Decisão registrada

**SPEC-R5-02:** vale a decisão fechada da seção 3 do GOAL. Em `pre.model` o Aether só observa; nota e reinjeção pendentes ficam guardadas para o próximo `pre.prompt` ou `session.start`.

## Correções, na ordem

P1 = CRITICAL/HIGH; P2 = MEDIUM; P3 = LOW (podem ir para o backlog do SHIPPED). Os itens 3 e 4 compartilham o leitor de autorização; 4 a 7, 9, 10, 12, 13 e 16 a 19 tocam `host-install.ts`: não paralelizar.

| # | Pri. | Achados | Arquivos | Comportamento exigido | Teste que tem de falhar no código atual |
|---|------|---------|----------|-----------------------|------------------------------------------|
| 1 | P1 | DEL-R5-01 | `src/adapters/hosts/shared/host-process.ts`; `tests/integration/host-codex.test.ts` ou teste novo do runner | Nenhum binário é resolvido pelo diretório atual: `taskkill` por `%SystemRoot%\System32\taskkill.exe`; todo filho (inclusive shim via `cmd.exe`) recebe `NoDefaultCurrentDirectoryInExePath=1`. | Windows, com a variável ausente no ambiente do teste: (a) `taskkill.exe` marcador na raiz, `codex.cmd` falso que responde `hooks/list` e fica vivo, `host status --host codex`; (b) `node.exe` marcador na raiz, shim `.cmd` que chama `node`, `host detect` com cwd na raiz. Hoje os dois marcadores aparecem. |
| 2 | P1 | DEL-R5-02 | `src/contracts/path-safety.ts`; `src/adapters/hosts/shared/output-source.ts`; `docs/reference/security.md` | Em win32, qualquer par inicial de `\` ou `/` é UNC. O leitor reaplica a guarda após `resolve` e recusa o que não está lexicalmente sob `allowedRoot` antes de qualquer `fs`. | Unitário: `isUncPath('/\\127.0.0.1\\s\\f')` e `'\\/…'` devem ser `true`; `readExternalOutput` com esse caminho responde `unc_path` (hoje `unreadable`). Incluir o aviso "Saved to:" no tradutor do Copilot. |
| 3 | P2 | CODE-R5-01 (=DEL-R5-04) | `src/application/hook-run.ts`; `tests/unit/hook-run.test.ts` | Arquivo de provider quebrado que não é a autorização do escopo não desliga o `--enforce`; é ignorado com registro na telemetria. Autorização ilegível continua falhando aberto. | Autorização revogada válida + `notes.json` = `{ broken` + `--enforce`: espera `deny`. Hoje responde vazio. |
| 4 | P2 | DEL-R5-05 (=CODE-R5-04) | `src/application/host-install.ts`, `src/cli/commands/host.ts` | `status` valida a autorização do escopo (dependência injetada): ausente ou ilegível dá `enforce_active: false` e aviso (`authorization_missing` / `authorization_unreadable`). | `install --enforce`, `status` sem `authorization.json` e depois com um inválido: espera `false` e o aviso. Hoje `true`, sem aviso. Fazer depois do item 3 (mesmo leitor). |
| 5 | P2 | DEL-R5-03 | `src/domain/json-edit.ts`, leitor de providers, `src/application/host-install.ts`, `hook-run.ts` | Erro de JSON informa arquivo e posição, nunca o conteúdo. | Config `{"env":{"DB_PASSWORD": Pa55w0rd}}` no `plan` e provider `{"password": Pa55w0rd}` no `hook run`: `Pa55w0rd` não pode aparecer em stderr nem em `hooks.ndjson`. Hoje aparece nos três. |
| 6 | P2 | DEL-R5-07 | `src/application/host-install.ts`; `tests/unit/host-install.test.ts` | Escopo de projeto com `root` igual ao home, ou com alvo igual ao alvo de usuário, falha antes de escrever e indica `--scope user`. | Home falso, `--root <home>`, `install --host codex` (e os outros 3): espera erro e nada gravado. Hoje `created`. |
| 7 | P2 | DEL-R5-06 | `src/application/host-install.ts` | Manifesto só é aceito com `config.path` absoluto e igual ao do layout, `root` igual à raiz, `node_path`/`bin_path` absolutos não UNC; manifesto rastreado pelo Git é recusado. Coordenar com o DEL-R5-09 (projeto movido). | Manifesto com `config.path` relativo, `root` alheio e `previous_content` hostil; `uninstall` com cwd na raiz: espera exit 6 e arquivo intacto. Hoje `restored` com o hook injetado. |
| 8 | P2 | SPEC-R5-02 | `src/application/hook-run.ts`; `tests/unit/hook-run.test.ts` (linhas ~560 e ~793); `adapters/hosts/antigravity/index.ts`; `DESIGN` (tabela por evento); matriz; `docs/guides/agent-hosts.md`; ADR-006 | **Decisão do orquestrador (seção 3 do GOAL):** em `pre.model` o Aether só observa. Nota e reinjeção pendentes ficam guardadas para o próximo `pre.prompt` ou `session.start`. Sem injeção em `pre.model` em nenhum host. Corrigir nota da matriz e o texto de Compaction do guia. | AT-533 reescrito: `pre.model` com marcador novo e com nota pendente devolve saída vazia; o `pre.prompt` seguinte entrega os dois. Hoje o `pre.model` injeta. |
| 9 | P2 | SPEC-R5-01 (=CODE-R5-02) | `src/application/host-install.ts`, `src/cli/commands/host.ts` | `status` só olha o layout de usuário quando não há manifesto de projeto; falha de um host vira warning/`UNKNOWN` e não derruba os outros. | `~/.claude` falso como junction, instalação de projeto, `host status` (um e os 4): exit 0 com relatório. Hoje exit 2. |
| 10 | P2 | SPEC-R5-04 | `src/application/host-install.ts`, `src/ports/host-bridge.ts`, `help.ts`, `docs/reference/cli.md` | `status` traz `proven_versions` e, fora delas, o warning `unverified_host_version`. | Instalar e consultar com binário falso 9.9.9: espera os dois campos. Hoje faltam. |
| 11 | P2 | CODE-R5-03 | `src/domain/hook-policy.ts`; `tests/unit/hook-run.test.ts:240-250` | `omitted:` só para item que não cabe sozinho no limite; os demais ficam sem marca e vão no turno seguinte. | Dois itens L0 de 6000 caracteres, limite 10000: o turno 2 entrega `handoff:b`. Hoje o turno 2 é vazio. |
| 12 | P2 | CODE-R5-05 | `src/application/host-install.ts` | `plan` calcula entradas adicionadas e removidas contra o arquivo atual. | Instalar, apagar `PreCompact`, `plan`: `entries_added` contém a entrada. Hoje vazio. |
| 13 | P2 | DEL-R5-08 | `RUNBOOK` §5; `src/application/host-install.ts` | §5 manda repetir as mesmas flags; `install` avisa `enforce_removed` quando tira o bloqueio. | `install --enforce` e depois `install`: espera o warning. Hoje nenhum. |
| 14 | P2 | SPEC-R5-03 | `docs/guides/agent-hosts.md` | Exemplo com `expires_at` distante e fictício e aviso de que precisa ser futuro. | Teste de documentação: o JSON do guia, revalidado com `now` = 2030-01-01 e `status: active`, é aceito. Hoje `authorization_expired`. |
| 15 | P3 | SPEC-R5-05 | `src/cli/hook-entry.ts` | Falha em instalação de usuário também vai para telemetria quando há raiz conhecida (ou a do home). | `--scope user`, stdin vazio ou prazo estourado: há linha no NDJSON. |
| 16 | P3 | CODE-R5-06 | `src/application/host-install.ts` | Marcador só é procurado na seção de hooks. | `permissions.allow` citando o hook: `install` sai 0. Hoje 6. |
| 17 | P3 | CODE-R5-07, CODE-R5-08 | `src/application/host-install.ts` | Retomada de lock confere um token; `uninstall` relê antes de gravar ou apagar. | Injetar escrita concorrente entre a leitura e a gravação do `uninstall`: a edição sobrevive. Lock: duas retomadas simuladas, só uma entra. |
| 18 | P3 | DEL-R5-12 | `src/application/host-install.ts` | Relatório do `install` traz `enforce_active`. | Versão não provada com `--enforce`: `enforce_active: false`. |
| 19 | P3 | DEL-R5-09 | `src/application/host-install.ts`; `RUNBOOK` §6 e §8 | Projeto movido tem caminho de saída (aceitar ou documentar); o one-liner do §8 não usa o caminho antigo. | Instalar, renomear a pasta, `uninstall`: remove as entradas. |
| 20 | P3 | DEL-R5-10 | `src/cli/hook-entry.ts` | Payload de muitos objetos pequenos responde neutro dentro do prazo, ou o limite é documentado. | 10 MB de `{},`: `latency_ms` < 2000. Hoje ~3,5 s. |
| 21 | P3 | DEL-R5-11 | `docs/reference/security.md` | Avisar que providers e banco de um clone são usados. | Teste de documentação: a seção Agent hosts de `security.md` cita `.aether/providers` vindos de um clone. Falha hoje. |
| 22 | P3 | SPEC-R5-06 (=CODE-R5-12) | `scripts/e2e/antigravity.mjs`; `tests/fixtures/hosts/antigravity/1.6.4/` | O E2E grava o stdin bruto, sem segredos, e as fixtures 1.6.4 são versionadas. | `host-matrix.test.ts` passa a exigir fixture da versão provada: falha hoje. |
| 23 | P3 | CODE-R5-09, CODE-R5-10 | `src/domain/hook-policy.ts`, `src/adapters/hosts/shared/`, instaladores | Tipos no domínio; helpers comuns. Refatoração sem mudar comportamento. | Teste de arquitetura: `src/domain` não importa de `ports/`. Falha hoje. |
| 24 | P3 | CODE-R5-11 | `tests/unit/` (store de estado do hook) | Cobrir `consumeNote` (nota nova sobrevive) e a disputa entre duas conexões. | Lacuna de teste: tem de falhar com o mutante (apagar todas as notas; `DEFERRED`), não no código atual. |

## Antes da rodada 2

- [ ] Itens 1 a 14 corrigidos, cada um com o teste vermelho antes e verde depois.
- [ ] `npm run verify` e `npm run verify:pack` sozinhos, um depois do outro, no mesmo SHA.
- [ ] `npm run e2e:hosts`: tentar uma execução única dos 4 hosts (obrigatória no commit final).
- [ ] BUILD_REPORT atualizado (desvios e rastreabilidade do AT-533 e AT-541).
- [ ] Voltam as três crews: todas têm achados abertos.
