# ROADMAP: R5-HARNESS-ADAPTERS Remediation

## Document Control

| Attribute | Value |
|-----------|-------|
| Feature | R5-HARNESS-ADAPTERS |
| Generated At | 2026-12-24 |
| Current Score | 96,48/100 (cinco dimensões); 96,25 (três crews), SHA `d42f2db` |
| Target Score | 5 dimensões >= 90, zero MEDIUM (atingido) |
| Current Verdict | PASS (conferência extra pós-rodada 3, autorizada pelo usuário, fora do limite de 3 rodadas) |
| Related Validation | `VALIDATION_REPORT_R5_HARNESS_ADAPTERS.md` |

## Backlog (aberto)

10 itens, todos LOW, para o SHIPPED. Nenhum bloqueia a Fase 4. Na rodada 3 (`33d8397`) o estado era CONDITIONAL, 96,58 e 96,45, com 1 MEDIUM e 7 LOW, e o goal parado pela seção 8 do GOAL. O item 1 (DEL-R5-18, MEDIUM) está **FECHADO** em `d42f2db`; a numeração 2 a 8 é a da rodada 3 e 9 a 11 vêm da conferência extra. Os itens 3, 4, 5, 9 e 10 tocam `host-install.ts`; 4 e 5, `git-tracking.ts`; 6 e 7, `host-files.ts`: não paralelizar cada grupo.

| # | Pri. | Achado | Arquivos | Critério de pronto |
|---|------|--------|----------|--------------------|
| 1 | — | ~~DEL-R5-18~~ **FECHADO** | `RUNBOOK` §6; `docs/guides/agent-hosts.md` (Troubleshooting); `host-install.ts` (relatório do `uninstall`, se for por código) | Seguindo só o texto: instalar com `--enforce`, autorização `active`, renomear, desinstalar e reinstalar mantém o mesmo `scope` e o `enforce`; `SessionStart` injeta e `PreToolUse` não nega. Teste que executa esse roteiro e falha em `33d8397` |
| 2 | P3 | CODE-R5-21 | `tests/unit/` | Os três mutantes (marcar `omitted:` sem anúncio; sem prioridade para `authorization`; sem prazo de leitura) fazem um teste falhar |
| 3 | P3 | CODE-R5-19 (= SPEC-R5-12) | `host-install.ts`; `provider-files.ts` | 101 arquivos sem `--enforce`: `status` traz `provider_files_over_limit`. Arquivos não lidos por tempo aparecem na telemetria |
| 4 | P3 | DEL-R5-20 (= SPEC-R5-13) | `host-install.ts`; `git-tracking.ts` | Sem `git` no PATH: a mensagem diz "não verificável" e o que fazer; o primeiro `install` avisa ou recusa antes de escrever |
| 5 | P3 | DEL-R5-19 (inclui CODE-R5-20) | `host-install.ts`; `git-tracking.ts` | `root: /./proc/self/cwd` é recusado; com `GIT_DIR`, `GIT_LITERAL_PATHSPECS` ou `GIT_INDEX_FILE` alheios, manifesto rastreado segue `tracked` |
| 6 | P3 | CODE-R5-18 | `host-files.ts` | Pasta sem permissão de escrita: o erro nomeia a permissão, não "another host operation"; corrida do lock continua sem erro cru |
| 7 | P3 | CODE-R5-14 (resíduo) | `host-files.ts` | Um concorrente não apaga claim alheio (teste com a concorrência injetada), ou comentário corrigido e risco aceito no BUILD_REPORT |
| 8 | P3 | SPEC-R5-11 | `DESIGN` linha 445 | A frase sobre `host_binary_changed` concorda com a linha 478 |
| 9 | P3 | CODE-R5-22 | `host-install.ts`; `exit-codes.ts` | Projeto movido sem entrada reconhecida, pasta `sk-learn-experiments`: a saída do processo ainda permite recuperar escopo e `--enforce` (flags íntegras ou instrução de ler o manifesto antes de apagar) |
| 10 | P3 | DEL-R5-21 | `host-install.ts`; guia; `RUNBOOK` §6; `security.md` | Relatório e texto avisam que as flags vêm de um manifesto achado na pasta e só valem se a pasta e os providers são seus |
| 11 | P3 | DEL-R5-22 | `RUNBOOK` §6 | O bloco "cópia independente" manda repetir `--enforce` se `reinstall_with` o trouxe |

## Rodada 2 (histórico: 13 fechados; CODE-R5-14 parcial, reaberto no item 7 acima)

14 achados na época: 2 MEDIUM, 12 LOW. Ordem: MEDIUM; depois os LOW de segurança, requisito, robustez, texto e testes. Itens 3 e 5 mexem em `isGitTracked` (junto com o 14); 4, 6 e 14 no leitor de providers; 2 e 9 na mesma linha de `enforce_active`: não paralelizar esses grupos.

| # | Pri. | Achado | Arquivos | Comportamento exigido | Teste que tem de falhar em `7e7b6d7` |
|---|------|--------|----------|-----------------------|--------------------------------------|
| 1 | P2 | CODE-R5-13 | `src/application/hook-run.ts` (linha 447 e `SyncResult.partial`); DESIGN linha 538; `docs/guides/agent-hosts.md:110`; `tests/unit/hook-remediation.test.ts` | Apagar a supressão: a admissão já mantém o item do arquivo quebrado ou apagado. Revogação sai como `removed:` mesmo com outro arquivo quebrado; arquivo quebrado não vira `removed:`. Corrigir os textos. | Contribuição L1 injetada, `notes.json` = `{ broken`, contribuição passa a `revoked`: o prompt seguinte traz `removed: contribution:mc-001`. Hoje vazio. O teste "neither hides..." continua verde. |
| 2 | P2 | DEL-R5-13 | `src/application/host-install.ts` (status e relatório do install); `docs/reference/cli.md`; guia | `trust.state = pending` dá `enforce_active: false` e aviso `enforce_pending_trust`; com `UNKNOWN`, avisar que a confiança não foi conferida. | Codex falso cujo `hooks/list` não lista os hooks, `--enforce`, autorização revogada: `enforce_active` = `false`. Hoje `true`. |
| 3 | P3 | DEL-R5-14 | `src/cli/commands/host.ts` (`isGitTracked`); `docs/reference/security.md` | Havendo `.git` em algum ancestral, git ausente ou erro diferente de "não rastreado" (exit 1) conta como não confiável. Recusar `/proc/`. Documentar que sem `.git` (ZIP) a origem do manifesto não é verificável. | Manifesto hostil rastreado, PATH sem git, `uninstall`: exit 6 e arquivo intacto. Hoje `restored`. |
| 4 | P3 | DEL-R5-15 | `src/cli/shared.ts:352` | Erro de JSON informa arquivo e posição (`safeErrorMessage`), nunca o conteúdo. | `contracts validate` de `{"password": Pa55w0rd}`: a saída não contém `Pa55`. Hoje contém. |
| 5 | P3 | SPEC-R5-07 (REQ-555) | `src/cli/commands/host.ts`, runner de processo | `GIT_OPTIONAL_LOCKS=0` no ambiente do `ls-files`. | `git.cmd` falso que grava o ambiente, `host status` com manifesto: a variável é `0`. Hoje vazia. |
| 6 | P3 | DEL-R5-17 | `src/cli/provider-files.ts`; guia | O teto de 100 arquivos não esconde a autorização: ela continua sendo lida (a injeção pode seguir neutra). | Autorização revogada + 101 `n*.json`, `--enforce`: `deny`. Hoje vazio. |
| 7 | P3 | CODE-R5-14 | `src/adapters/hosts/shared/host-files.ts` | Falha ao apagar ou criar o claim (`ENOENT`, `EPERM`, `EACCES`) vira "Another host operation", sem erro cru. | Lock velho e `.takeover` velho criado como diretório: `lock()` responde a mensagem de ocupado. Hoje lança `EPERM`. |
| 8 | P3 | CODE-R5-15 | `src/domain/hook-policy.ts` | Item que não cabe é anunciado mesmo sem outro incluído; remoções que estouram viram `removed: N item(s)` e o estado avança. | Um item de 20000 caracteres, limite 10000: há `omitted (limit)`. 400 remoções + 1 item: entrega. Hoje `null` nos dois. |
| 9 | P3 | SPEC-R5-09 | `src/application/host-install.ts` (`checkHost`); `cli.md` | `enforce_active` igual ao que o hook faz; com `runtimeVersion` no adapter, não exigir `binaryKept` (ou documentar a diferença). | Binário do claude com mtime alterado, `--enforce`, revogada: `status` e `PreToolUse` concordam. Hoje `false` e `deny`. |
| 10 | P3 | SPEC-R5-08 | `docs/guides/agent-hosts.md` | Troubleshooting cobre projeto movido (`manifest_corrupt: root mismatch`): `uninstall` e `install`. | Teste de documentação: o guia cita `root mismatch`. Hoje não cita. |
| 11 | P3 | DEL-R5-16 | `RUNBOOK_R5_HARNESS_ADAPTERS.md` §3 | Linhas para `provider_skipped`, `authorization_unreadable`, `payload_too_complex`, `payload_too_large`, `invalid_json`; comando com `--schema <id>`. | Teste de documentação: as cinco razões aparecem no runbook. Hoje zero. |
| 12 | P3 | SPEC-R5-10 | `DESIGN` seção `status` | Listar `proven_versions` e `consistency: UNKNOWN`. | Teste de documentação sobre essa seção. Falha hoje. |
| 13 | P3 | CODE-R5-16 | `tests/unit/` | (a) terceiro item muda e o aviso do item gigante não se repete; (b) revogação com arquivo quebrado (item 1); (c) retomada com o `.takeover` já tomado. | (b) falha em `7e7b6d7`. (a) e (c) são lacuna de teste: o código atual passa; têm de falhar com o mutante (nunca gravar `omitted:`; tirar o claim). |
| 14 | P3 | CODE-R5-17 | `src/cli/provider-files.ts`, `src/adapters/fixture-providers/`, `src/cli/commands/host.ts` | Um leitor em `adapters/` com política de erro injetada; consulta ao Git em um adapter. Sem mudar comportamento. | Teste de arquitetura: nem `provider-files.ts` importa `node:fs` nem `commands/host.ts` monta argumentos do git. Falha hoje. |

### Antes da rodada 3 (cumprido; LOW restantes listados acima)

- [x] Itens 1 e 2 corrigidos, com teste vermelho antes e verde depois (bastam para tirar os MEDIUM).
- [x] LOW: corrigir ou levar ao backlog do SHIPPED, dizendo qual.
- [x] `npm run verify`, `npm run verify:pack` e `npm run e2e:hosts` no mesmo SHA, um depois do outro.
- [x] BUILD_REPORT atualizado.

## Rodada 1 (histórico: os 24 itens estão fechados)

### Decisão registrada

**SPEC-R5-02:** vale a decisão fechada da seção 3 do GOAL. Em `pre.model` o Aether só observa; nota e reinjeção pendentes ficam guardadas para o próximo `pre.prompt` ou `session.start`.

### Correções, na ordem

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

### Antes da rodada 2

- [x] Itens 1 a 14 corrigidos, cada um com o teste vermelho antes e verde depois.
- [x] `npm run verify` e `npm run verify:pack` sozinhos, um depois do outro, no mesmo SHA.
- [x] `npm run e2e:hosts`: tentar uma execução única dos 4 hosts (obrigatória no commit final).
- [x] BUILD_REPORT atualizado (desvios e rastreabilidade do AT-533 e AT-541).
- [x] Voltam as três crews: todas têm achados abertos.
