# DEFINE: R5 Harness Adapters (`R5-HARNESS-ADAPTERS`)

> Ligar o Aether a Claude Code, Codex, GitHub Copilot CLI e Antigravity por hooks instaláveis, reversíveis e à prova de falha, com um único handler (`aether hook run`) sobre os casos de uso existentes.

## Metadata

| Attribute | Value |
|-----------|-------|
| **Feature** | `R5-HARNESS-ADAPTERS` |
| **Date** | `2026-12-24` |
| **Author** | `define-agent` |
| **Baseline** | `v0.5.0-r3`; branch `r5-harness-adapters` (HEAD `7a4036a` na data do Define) |
| **Alvo** | `v0.6.0-r5` |
| **Plano** | [GOAL_R5_HARNESS_ADAPTERS.md](GOAL_R5_HARNESS_ADAPTERS.md) (prevalece sobre o AgentSpec onde a seção 4 diz) |
| **Status** | `✅ Shipped` |
| **Clarity Score** | `14/15` |

---

## Problem Statement

O Aether já admite contexto, descarrega saídas extensas e grava checkpoints, mas só quando alguém chama a CLI à mão: nenhum host o aciona. O operador não tem como instalar o Aether em um projeto, ver o que ele faz dentro do host e removê-lo sem danificar a configuração que já existia.

---

## Target Users

| User | Role | Pain Point |
|------|------|------------|
| **Operador Olimpo** | Usa os 4 hosts em Windows 11 | Saídas longas consomem a janela e a continuidade se perde na compactação; não quer editar JSON de hook à mão nem arriscar os hooks que já tem. |
| **Host (harness)** | Executa `aether hook run` a cada evento | Um hook lento, com exit `2` ou com saída fora do formato bloqueia o usuário. |
| **Mantenedor do Aether** | Evolui a arquitetura hexagonal | Precisa somar hosts sem duplicar regra de negócio nos adapters. |
| **Revisor (`CouncilCrew`)** | Decide o gate `>= 90` | Precisa distinguir capacidade provada no host real de capacidade apenas documentada. |

---

## Goals

| Priority | Goal |
|----------|------|
| **MUST** | **G1:** instalar, inspecionar e remover a integração de cada um dos 4 hosts sem perder um byte de configuração alheia. |
| **MUST** | **G2:** um handler e quatro tradutores; o host nunca trava por falha do Aether. |
| **MUST** | **G3:** efeito real no host: injeção, offload de saída extensa, continuidade e bloqueio opcional. |
| **MUST** | **G4:** só anunciar capacidade provada por teste nativo na versão instalada. |
| **SHOULD** | **G5:** `--scope user` e fechamento dos itens `LOW` herdados do R3. |

---

## Success Criteria

- [ ] 4/4 hosts: `install` repetido altera 0 bytes; `install` + `uninstall` devolve o SHA-256 original; hooks de terceiros intactos.
- [ ] 100% dos casos de falha de `hook run` (AT-515..AT-522) terminam com exit `0` e sem decisão de bloqueio.
- [ ] Saída de `25.000+` tokens restaurada com SHA-256 idêntico.
- [ ] `hook run` a frio `< 500 ms` com a máquina livre.
- [ ] Claude Code `PASS` no `npm run e2e:hosts`; Codex, Copilot e Antigravity `PASS` ou `experimental` com causa externa comprovada em 2 tentativas.
- [ ] No máximo **3** chamadas headless por host em cada E2E completo.
- [ ] 15 schemas registrados; os 14 anteriores idênticos byte a byte.
- [ ] `npm run verify` e `npm run verify:pack` com exit `0`.

---

## Detailed Requirements

### A. Comandos `host`

| ID | Prioridade | Requisito |
|----|------------|-----------|
| REQ-501 | MUST | `aether host detect --json` lista os 4 hosts com presença e versão. Host ausente aparece como ausente, sem erro. |
| REQ-502 | MUST | `aether host plan --host <id> [--scope] --json` mostra o diff e não escreve nada. |
| REQ-503 | MUST | `aether host install --host <id> [--scope] [--enforce] --json` usa escopo de projeto por padrão e grava um manifesto com o digest anterior e as entradas criadas. No Claude Code o alvo padrão é `.claude/settings.local.json`, em forma `command` + `args`, sem shell; os caminhos dos outros hosts são confirmados por captura no Design. |
| REQ-504 | MUST | Repetir `install` não altera nenhum byte. |
| REQ-505 | MUST | `uninstall` remove só as entradas do Aether; sem outra mudança, o arquivo volta byte a byte (arquivo criado pelo Aether deixa de existir). Hooks e chaves de terceiros ficam intactos. |
| REQ-506 | MUST | Se o usuário editou o arquivo depois do `install`, `uninstall` preserva as edições dele. |
| REQ-507 | MUST | `aether host status [--host] --json` informa instalação, capacidades por evento (`OBS`/`INJ`/`TRF`/`N/D`) com versão provada, confiança pendente (Codex) e, se `experimental`, a causa. O que não puder ser verificado sai como `UNKNOWN`. |
| REQ-508 | SHOULD | `--scope user` instala e remove no diretório home; só é testado contra home falso. |
| REQ-509 | MUST | Escrever o contrato aditivo `aether.HostIntegrationManifest/v1` (15º schema) e validar o manifesto contra ele. Reusar `aether.HookEnvelope/v1`; os 14 schemas atuais ficam congelados. |
| REQ-510 | MUST | Antes de qualquer escrita, `install`, `uninstall` e `plan` recusam symlink/junction (alvo ou ancestral). |
| REQ-511 | MUST | Antes de qualquer I/O, esses comandos recusam caminho UNC. |
| REQ-512 | MUST | Configuração do host inválida (JSON malformado ou forma inesperada) gera erro antes de qualquer escrita. |
| REQ-513 | MUST | Manifesto ausente ou corrompido: `status` relata e `uninstall` não apaga nada que não possa atribuir ao Aether. |
| REQ-514 | MUST | Versão de host sem prova nativa: `status` a marca como não verificada e rebaixa o que é anunciado; o hook segue sem bloquear. |

### B. `hook run`: núcleo e falha segura

| ID | Prioridade | Requisito |
|----|------------|-----------|
| REQ-515 | MUST | `aether hook run --host <id>` lê o JSON nativo em `stdin`, normaliza para `HookEnvelope/v1` válido, chama os casos de uso existentes e traduz a resposta. Regra de negócio fora do adapter (port `src/ports/host-bridge.ts`). |
| REQ-516 | MUST | Payload vazio: exit `0`, sem decisão, diagnóstico só em `stderr`/telemetria. |
| REQ-517 | MUST | JSON inválido: mesma regra. |
| REQ-518 | MUST | Payload acima de 10 MiB: mesma regra, sem carregar o excedente e sem efeito persistente. |
| REQ-519 | MUST | Evento desconhecido (ou sem equivalente, como `Stop`/`SessionEnd`), host inválido ou flag inválida no `hook run`: mesma regra. Exit `2` nunca sai de `hook run`. |
| REQ-520 | MUST | Banco SQLite travado: exit `0` sem decisão dentro do prazo interno (proposta: `<= 2000 ms`; o Design pode reduzir). |
| REQ-521 | MUST | Provider configurado mas ausente ou indisponível: exit `0` sem decisão. |
| REQ-522 | MUST | Estouro do prazo interno de qualquer etapa: exit `0` sem decisão, sem escrita parcial. |
| REQ-523 | MUST | `stdout` de `hook run` contém apenas a resposta no formato do host (ou nada); diagnóstico nunca vai para `stdout`. A tabela de exit codes continua valendo nos demais comandos. |

### C. Comportamento por evento

| ID | Prioridade | Requisito |
|----|------------|-----------|
| REQ-524 | MUST | Sem providers configurados no projeto, o hook não injeta projeção e sai com `0`. |
| REQ-525 | MUST | `session.start` injeta a projeção `L0`/`L1`; onde o host não suporta, injeta no primeiro `pre.prompt`, uma única vez. |
| REQ-526 | MUST | `pre.prompt` admite contexto e injeta só o que mudou desde a última revisão; sem suporte, registra `N/D`. |
| REQ-527 | MUST | `pre.tool` apenas observa por padrão, mesmo com autorização revogada. |
| REQ-528 | MUST | Com `--enforce` e `themis.TaskAuthorization/v3` revogada, expirada ou fora de escopo, `pre.tool` nega no formato explícito do host. Onde o host não bloqueia, só observa. |
| REQ-529 | MUST | `post.tool` com saída extensa (`25k+` tokens) guarda o original no Blob Store e, onde há `TRF`, entrega ao modelo a versão filtrada com `artifact_uri`. |
| REQ-530 | MUST | Sem `TRF`, `post.tool` guarda e injeta ponteiro de até 200 tokens e não declara economia. |
| REQ-531 | MUST | `compaction` grava checkpoint determinístico; sem suporte, registra `N/D`. |
| REQ-532 | MUST | O checkpoint é restaurado após a compactação ou na sessão seguinte, onde o host permite, com a revalidação de autorização existente e `side_effects_replayed: 0`. |
| REQ-533 | SHOULD | `pre.model` só observa, se o host expuser; senão `N/D`. |

### D. Convivência, isolamento, desempenho

| ID | Prioridade | Requisito |
|----|------------|-----------|
| REQ-534 | MUST | Claude Code e Copilot no mesmo repositório processam cada evento lógico uma vez (o Copilot também carrega hooks de `.claude/`). |
| REQ-535 | MUST | O mesmo evento entregue de novo (inclusive em paralelo) não duplica artefato, admissão, checkpoint nem injeção; há um único escritor por sessão entre processos. |
| REQ-536 | MUST | Nenhum dado de um projeto é lido ou injetado em outro, independentemente do `cwd` do processo do hook. |
| REQ-537 | MUST | Segredos sintéticos são removidos de telemetria, diagnósticos e fixtures capturadas; fixtures não têm dado pessoal. |
| REQ-538 | MUST | Cada execução registra diagnóstico e telemetria (host, evento, efeito, motivo); `cache_read`/`cache_write` ficam `"UNKNOWN"`. |
| REQ-539 | MUST | `hook run` a frio abaixo de 500 ms com a máquina livre, em todos os eventos, inclusive `post.tool` com 25k+ tokens. O limite não sobe. |
| REQ-540 | MUST | Sem daemon, sem LLM no Aether e sem dependência nova em produção. |

### E. Prova em host real e entrega

| ID | Prioridade | Requisito |
|----|------------|-----------|
| REQ-541 | MUST | Cada célula `INJ`/`TRF` tem captura nativa versionada em `tests/fixtures/hosts/<host>/<versão>/`; sem prova é rebaixada para `OBS`/`N/D` na matriz e no `ADR-006`. |
| REQ-542 | MUST | `npm run e2e:hosts` registra host, versão, evento, efeito observado e resultado; fica fora do `verify` e do CI. |
| REQ-543 | MUST | No máximo **3** chamadas headless por host em cada E2E completo; nenhum script ou artefato permite ou registra mais. |
| REQ-544 | MUST | Host impedido por login, cota ou política externa após 2 tentativas é entregue `experimental`, com causa exata em `host status`, matriz e `SHIPPED`. Não vale para o piloto (Claude Code; alternativa Codex) nem para defeito do Aether. |
| REQ-545 | MUST | Os outros três adapters só começam depois de o piloto passar no teste nativo. |
| REQ-546 | MUST | O E2E usa só projetos temporários fora do repositório; nunca escreve em `~/.claude`, `~/.codex`, `~/.copilot`, `~/.gemini` nem lê credenciais; os digests dos arquivos globais de hooks são iguais antes e depois. |
| REQ-547 | SHOULD | README, `docs/guides/agent-hosts.md`, runbook (instalação local com `aether` no `PATH`), CI e `verify:pack` cobrem os comandos novos. |

### F. Higiene herdada do R3

| ID | Prioridade | Requisito |
|----|------------|-----------|
| REQ-548 | SHOULD | `SPEC-02`: `runBenchmarkCli` deixa de descartar `SeedTelemetryResult.warnings` de `seedSeenTelemetryEvents`. |
| REQ-549 | SHOULD | `CODE-R3-02`: helper único de truncamento por tokens para `ctx-provider.ts` e `ctx-read.ts`. |
| REQ-550 | SHOULD | `CODE-R3-04`: consolidar o helper de path-safety de `atomic-blob-store.ts` e conter o `join` de `createFsBenchmarkFixtureLoader` no diretório raiz. |
| REQ-551 | SHOULD | `DEL-R3-02`: detalhe **irrecuperável**; registrar assim, sem declarar correção. |
| REQ-552 | SHOULD | `DEL-R3-03`: detalhe **irrecuperável**; mesma regra. |
| REQ-553 | SHOULD | `DEL-R3-05`: detalhe **irrecuperável**; mesma regra. |
| REQ-554 | SHOULD | O teste de tempo de `tests/unit/cli.test.ts` usa até 3 tentativas, como `run-gate.mjs`, sem mudar o limite de 500 ms. |
| REQ-555 | MUST | Nenhuma leitura de Git feita pelo Aether toma lock opcional: o subprocesso roda com `GIT_OPTIONAL_LOCKS=0`. Hoje `git status` interrompido pelo timeout pode deixar `.git/index.lock` no repositório do usuário (observado neste repositório em `2026-12-24`, durante a suíte). |

#### Buscas feitas para os `DEL-*`

O único texto existente sobre os três é: "Higiene operacional/segurança `LOW` deferida na auditoria DeliveryCrew Pass 2" (`SHIPPED_2026-12-24.md`, linhas 116-118). O `VALIDATION_REPORT_R3` apenas lista os IDs (linha 38).

1. `grep -nE 'DEL-R3-0'` nos 6 arquivos de `.agents/sdd/archive/R3-CTX-DATA-PLANE/`.
2. `git log --all -S "DEL-R3-02|03|05"`: só o commit `43b686b`.
3. `git log --all -E --grep='DEL-R3-0|CREW_'`: nenhum resultado.
4. `git log --all --name-status -- '*CREW_*' '*VALIDATION_REPORT_R3*' '.agents/sdd/reports/*R3*'`: nenhum relatório de crew foi versionado.
5. `git grep -nE 'DEL-R3-0[235]'` em todos os commits de `git rev-list --all`: só as linhas acima.
6. `git fsck --unreachable --no-reflogs` + `git cat-file -p` de cada objeto: nada. `git stash list` vazio; `git reflog --all` sem outra linha de trabalho.
7. Busca no working tree (fora de `archive/`, `node_modules`, `.git`): só a menção no plano do R5.

Não foram consultados logs de sessão de agentes fora do repositório.

---

## Acceptance Tests

Prova: **U** = unitário; **I** = integração (processo real da CLI, `mkdtemp`, home falso); **E2E** = nativo no host instalado.

| ID | Cenário | Given | When | Then | Prova |
|----|---------|-------|------|------|-------|
| AT-501 | Detect | `PATH` controlado com 1 host falso e 3 ausentes | `host detect --json` | 4 entradas com presença/versão; exit `0` | I |
| AT-502 | Plan sem escrita | Projeto com configuração alheia | `host plan` para cada host | Diff em JSON; digest e listagem de arquivos inalterados | I |
| AT-503 | Install | Projeto limpo, por host | `host install` | Entradas e manifesto criados no escopo de projeto; Claude usa `settings.local.json`, `command` + `args` | I |
| AT-504 | Idempotência | Integração instalada, 4 hosts | `install` de novo | 0 bytes alterados | I |
| AT-505 | Rollback | Configuração com hooks e chaves de terceiros; e projeto sem arquivo; 4 hosts | `install` e `uninstall` | SHA-256 original restaurado; arquivo criado é removido; terceiros intactos | I |
| AT-506 | Arquivo editado | Instalado; usuário adiciona chave e hook e muda formatação | `uninstall` | Só entradas do Aether saem; edições permanecem | I |
| AT-507 | Status | Instalado, um host sem confiança e um `experimental` (fixtures de estado) | `host status --json` | Capacidades e versão; confiança pendente ou `UNKNOWN`; causa exata | I |
| AT-508 | Escopo user | Home falso | `install`/`uninstall --scope user` | Só o home falso muda e volta ao original | I |
| AT-509 | Contrato 15 | Registro de schemas | `doctor --strict-compile` e conformidade | 15 compilam; manifesto válido passa, inválido falha; SHA-256 dos 14 anteriores iguais | U |
| AT-510 | Symlink | Alvo ou ancestral é symlink/junction, inclusive pendente | `plan`/`install`/`uninstall` | Erro antes de escrever; destino do link intacto | I |
| AT-511 | UNC | Raiz de projeto ou home em caminho UNC | Mesmos comandos | Erro antes de qualquer I/O | U |
| AT-512 | Configuração inválida | JSON truncado ou tipo errado no arquivo do host | `install` e `uninstall` | Erro; arquivo e manifesto inalterados | I |
| AT-513 | Manifesto ausente/corrompido | Entradas instaladas; manifesto apagado ou ilegível | `status` e `uninstall` | Problema relatado; nada alheio removido; nenhum byte mudado sem atribuição segura | I |
| AT-514 | Versão desconhecida | Versão fora das provadas | `status` e `hook run` | Não verificada e rebaixada; hook exit `0` sem bloqueio | I |
| AT-515 | Payload vazio | `stdin` vazio, 4 hosts | `hook run` | Exit `0`, sem decisão | I |
| AT-516 | JSON inválido | `stdin` truncado | `hook run` | Exit `0`, sem decisão; diagnóstico em `stderr` | I |
| AT-517 | Payload gigante | `stdin` > 10 MiB | `hook run` | Exit `0`, sem decisão, sem blob nem linha no banco | I |
| AT-518 | Evento/args desconhecidos | Evento `Stop` ou inventado; `--host x`; flag inválida | `hook run` | Exit `0`, sem decisão | I |
| AT-519 | Banco travado | Outro processo segura o lock de escrita | `hook run` com escrita | Exit `0`, sem decisão, dentro do prazo interno | I |
| AT-520 | Provider ausente | Configuração aponta para provider inexistente | `session.start`/`pre.prompt` | Exit `0`, sem injeção nem decisão | I |
| AT-521 | Timeout | Caso de uso com atraso injetado; `stdin` que não fecha | `hook run` | Exit `0` no prazo; estado íntegro | I |
| AT-522 | Separação de saída | Todos os eventos, com sucesso e falha | `hook run` | `stdout` vazio ou JSON do host; os demais comandos mantêm seus exit codes | I |
| AT-523 | Normalização | Fixtures nativas dos 4 hosts | Traduzir ida e volta | Envelope válido contra o schema e resposta no formato do host; adapters não importam regra de domínio | U |
| AT-524 | Sem providers | Projeto sem configuração de providers | `session.start` e `pre.prompt` | Exit `0`, nada injetado | I |
| AT-525 | Injeção inicial | Providers de fixture | `session.start`; em host sem suporte, dois `pre.prompt` | `L0`/`L1` injetados uma vez | I + E2E |
| AT-526 | Delta | Contexto já injetado | `pre.prompt` sem mudança e depois com 1 item alterado | Nada; depois só o item alterado | I |
| AT-527 | Observa por padrão | Sem `--enforce`, autorização revogada | Host chama uma ferramenta | Ferramenta executa; observação registrada | I + E2E |
| AT-528 | Bloqueio | `--enforce`; autorização revogada, expirada, fora de escopo | `pre.tool` | Negação explícita; no host real a ferramenta não executa (caso revogada) | I + E2E |
| AT-529 | Saída extensa | Saída de `25k+` tokens | `post.tool` e `output restore` | SHA-256 idêntico; onde há `TRF`, o modelo recebe a versão reduzida com `artifact_uri` | I + E2E |
| AT-530 | Ponteiro | Host sem `TRF` | `post.tool` extenso | Original guardado; injeção `<= 200` tokens; nenhuma economia declarada | U |
| AT-531 | Checkpoint | Sessão admitida e autorização válida | `compaction` (e em host sem o evento) | Checkpoint determinístico; ou `N/D` sem efeito | I |
| AT-532 | Continuidade | Checkpoint gravado | Sessão pós-compactação ou seguinte | Restaurado; `side_effects_replayed: 0`; autorização revogada bloqueia o restore sem travar o host | I + E2E |
| AT-533 | `pre.model` | Host com e sem o evento | `hook run` / `status` | Só observa; senão `N/D` | U |
| AT-534 | Convivência | Claude e Copilot instalados no mesmo repositório | O mesmo evento chega pelas duas configurações | Um único efeito persistente e uma injeção por host ativo | I + E2E |
| AT-535 | Evento duplicado | Mesmo payload, sequencial e em paralelo | `hook run` 2 vezes | 1 artefato/admissão/checkpoint; ambos exit `0` | I |
| AT-536 | Isolamento | Projetos A e B com conteúdos distintos; `cwd` do processo fora deles | Hooks alternados | Nada de A aparece em B, e vice-versa | I |
| AT-537 | Segredos | Segredos sintéticos em prompt, args e saída | `hook run` e varredura de fixtures | Ausentes de telemetria, `stderr` e fixtures (o blob bruto local preserva o original) | I |
| AT-538 | Telemetria | Execuções com sucesso e falha | Ler o NDJSON | Host, evento, efeito e motivo; `cache_*` = `"UNKNOWN"` | I |
| AT-539 | Desempenho | Máquina livre, processo novo, por evento | Medir `hook run` (até 3 tentativas) | `< 500 ms` | I |
| AT-540 | Sem daemon/deps | Build final | Comparar `dependencies`; listar processos após o hook | Nenhuma dependência nova, nenhum processo residente, nenhuma chamada a LLM | I |
| AT-541 | Captura e rebaixamento | Matriz e fixtures | Teste de coerência | Cada `INJ`/`TRF` tem fixture da versão declarada | U |
| AT-542 | E2E registrado | 4 hosts instalados | `npm run e2e:hosts` | Uma linha por host com versão, eventos, efeito e resultado | E2E |
| AT-543 | Teto de chamadas | Script com executor de host falso que falha sempre | E2E completo | No máximo 3 invocações por host | U |
| AT-544 | Experimental | Executor falso com erro de login em 2 tentativas; e com defeito do Aether | E2E e `status` | `experimental` com causa; defeito e piloto ficam `FAIL` | U |
| AT-545 | Gate do piloto | `BUILD_REPORT` | Revisar a ordem | E2E do piloto `PASS` registrado antes do chunk 3 | E2E |
| AT-546 | Config global | Digests dos arquivos globais de hooks antes | E2E completo | Digests iguais; nenhum hook criado neste repositório | E2E |
| AT-547 | Entrega | Pacote empacotado | `verify:pack` e checagem de docs | Comandos novos rodam do pacote; guias e runbook presentes | I |
| AT-548 | `SPEC-02` | NDJSON com linha malformada | `benchmark run --telemetry-path` | Aviso estruturado visível, sem quebrar o contrato do relatório | I |
| AT-549 | `CODE-R3-02` | Os dois chamadores | Testes de truncamento e busca do helper | Uma implementação; resultados anteriores preservados | U |
| AT-550 | `CODE-R3-04` | `relPath` com `..` e symlink no blob dir | Loader e blob store | Rejeitados por helper compartilhado | U |
| AT-551 | `DEL-R3-02` | `SHIPPED` do R5 | Inspeção | Consta como irrecuperável, com referência às buscas, não como fechado | U |
| AT-552 | `DEL-R3-03` | Idem | Idem | Idem para `DEL-R3-03` | U |
| AT-553 | `DEL-R3-05` | Idem | Idem | Idem para `DEL-R3-05` | U |
| AT-554 | Teste de tempo | `cli.test.ts` | Primeira medição simulada lenta | Passa se alguma de 3 `< 500 ms`; falha se as 3 excedem | U |
| AT-555 | Git sem lock | Executável `git` falso que registra o ambiente e excede o timeout | Consulta de frescor | `GIT_OPTIONAL_LOCKS=0` em todo subprocesso Git; nenhum `index.lock` restante | U |

---

## Out of Scope

- OpenCode; eventos fora do enum de `HookEnvelope/v1` (`Stop`, `SessionEnd`, `Interrupt`).
- Alterar qualquer dos 14 schemas; reescrever `system prompt`, prefixo ou `tool_schemas`; medir KV cache.
- Daemon, LLM no Aether, dependência nova em produção.
- Instalação na configuração global real do usuário; `git push`, PR, publicação npm.
- Conceder confiança ao hook do Codex em nome do usuário (fora do projeto temporário do E2E).
- E2E nativo no `verify` ou no CI; prova nativa fora desta máquina (Windows 11).
- `COMPACTION` D2/sumarização por LLM.

---

## Constraints

| Type | Constraint | Impact |
|------|------------|--------|
| Technical | Node `>= 24`, TypeScript, hexagonal; `node:sqlite` | Adapters em `src/adapters/hosts/<host>/`, port em `src/ports/host-bridge.ts` |
| Technical | Exit `2` bloqueia no Claude Code; falha de `preToolUse` nega no Copilot | `hook run` precisa capturar tudo e sair `0` |
| Security | Seção 7 do plano: nada em `~/.claude`, `~/.codex`, `~/.copilot`, `~/.gemini`; sem ler credenciais; bypass de permissão só em projeto temporário com prompt fixo | Testes com home falso |
| Resource | E2E usa conta e cota do usuário; teto de 3 chamadas por host | Prompts curtos; cada chamada precisa cobrir vários eventos |
| Quality | Não afrouxar teste, limite ou schema; `verify` roda sozinho | Falha de tempo só conta se repetir com a máquina livre |

> O usuário reduziu o teto de 10 (seção 6 e prompt da seção 9 do plano) para **3** chamadas por host. Este documento vale com 3.

---

## Technical Context

| Aspect | Value | Notes |
|--------|-------|-------|
| **Deployment Location** | `src/{ports,adapters/hosts,application,cli}/`, `contracts/`, `tests/`, `scripts/e2e-hosts.mjs` | Sem pasta `{FEATURE}/` isolada |
| **KB Domains** | Nenhum (o repositório não tem KB TS/SQLite) | Fontes: documentação oficial e ajuda local de cada host; `ADR-006` registra a troca do Context7 |
| **IaC Impact** | None | CLI local |
| **Reuso** | `admit.ts`, `compose.ts`, `checkpoint.ts`, `restore.ts`, `output-offload.ts`, `authorization.ts`, `path-safety.ts`, `cli/shared.ts` (`writeFileAtomicSync`) | |

---

## Assumptions

| ID | Assumption | If Wrong, Impact | Validated? |
|----|------------|------------------|------------|
| A-501 | Login dos 4 hosts está ativo nesta máquina | Host entregue `experimental`; no piloto e alternativa, round `BLOCKED` | [ ] |
| A-502 | A cota cobre capturas e E2E com até 3 chamadas por execução | Mesma consequência; risco maior em revalidações | [ ] |
| A-503 | 3 chamadas bastam para provar injeção, bloqueio, `TRF` e continuidade | Capacidades não exercitadas são rebaixadas | [ ] |
| A-504 | Claude Code troca a saída por `updatedToolOutput` (a matriz atual diz só `OBS + INJ`) | Piloto cai para ponteiro; avaliar Codex | [ ] |
| A-505 | Os payloads trazem identificadores de sessão e diretório estáveis o bastante para derivar `session_id`, `event_id` e escopo | Dedup e isolamento precisam de outra chave | [ ] |
| A-506 | A compactação é disparável em modo headless | Continuidade só com fixture; `compaction` não é anunciada como provada | [ ] |
| A-507 | `< 500 ms` é atingível com início de Node + SQLite no Windows | Exige lazy loading mais agressivo; o limite não muda | [ ] |

---

## Contradições e lacunas para o Design resolver

| # | Achado (código x plano) | Decisão pedida |
|---|--------------------------|----------------|
| C-01 | `bin.ts` lança `ProcessError` exit `2` para `stdin` > 10 MiB e `executeCliAction` converte erro de `parseArgs` em `2` e o resto em `6` (REQ-516..519) | Caminho próprio de `hook run` que nunca passa por essa tradução, inclusive falhas antes do dispatcher |
| C-02 | `SqliteStoreAdapter` usa `timeout: 5000` ms, acima do orçamento de 500 ms e do prazo de REQ-520 | `busy_timeout` configurável para o hook e prazo global; o `timeout` de `DatabaseSync` é síncrono e não é interrompido por timer |
| C-03 | `createCheckpoint` e `restoreSession` exigem `TaskAuthorization/v3`; um projeto sem Themis não tem | De onde o hook lê a autorização; sem ela, `compaction` registra sem checkpoint (e a matriz diz isso) ou outra saída sem afrouxar o contrato |
| C-04 | Nenhuma fonte de autorização nem lista de ferramentas/caminhos existe para `--enforce`; `TaskAuthorization.scope` é só `workspace/project/role` | Definir arquivo de autorização; "fora de escopo" = tupla divergente. Autorização ilegível falha aberta (decisão 5), o que deve ser documentado |
| C-05 | `admitContext` exige `model_profile`, `expected_revision` e providers; só há `fixture-providers` por diretório e nenhum formato de configuração de projeto | Formato da configuração do projeto e perfil padrão |
| C-06 | A projeção traz `ref`/`tokens`, não o conteúdo | Ler o conteúdo de `getSessionItems` e guardar a última revisão injetada por sessão |
| C-07 | `restoreSession` bloqueia se a revisão viva difere do checkpoint; um `pre.prompt` após a compactação muda a revisão | Ordem restore → admit |
| C-08 | `getLatestCheckpointForSession` é por sessão; "a sessão seguinte restaura" pode ter outro `session_id` | Consulta por projeto/escopo ou mapeamento de sessão |
| C-09 | `DEFAULT_DB_RELATIVE_PATH` resolve contra o `cwd` do processo; `buildScope` cai em `default/default` | Derivar raiz, banco e escopo do payload/instalação (REQ-536) |
| C-10 | `HookEnvelope/v1` exige `event_id` e não há garantia de que os hosts o enviem; Claude e Copilot têm `harness_id` diferentes | Chave de dedup independente do host, sem colapsar eventos legítimos repetidos |
| C-11 | "Sem providers, não injeta nada" x `post.tool` que injeta ponteiro ou troca saída | Este DEFINE lê a regra como valendo para a projeção: offload funciona sem providers |
| C-12 | `EXIT_CODE_METADATA` diz que exit `0` tem `stderr` vazio; a decisão 5 manda diagnóstico em `stderr` | `hook run` é exceção documentada (inclusive em `describe`/`help`) |
| C-13 | Contagem `14` fixa em `run-gate.mjs`, `help.ts`, `cli.test.ts` e conformidade | Atualizar para 15 no chunk 1 |

---

## Clarity Score Breakdown

| Element | Score (0-3) | Notes |
|---------|-------------|-------|
| Problem | 3 | Dor, afetados e impacto explícitos |
| Users | 3 | Quatro perfis com dor própria, incluindo o host como consumidor |
| Goals | 3 | MoSCoW e decisões da seção 3 fechadas |
| Success | **2** | Critérios numéricos e testáveis, mas login, cota e capacidades nativas não foram testados; parte dos ATs E2E pode virar rebaixamento, e o prazo interno (C-02) ainda não está fixado |
| Scope | 3 | Dentro e fora explícitos |
| **Total** | **14/15** | Gate `>= 14` atendido sem folga |

---

## Open Questions

Nenhuma bloqueia o Design. C-01..C-13 e A-501..A-507 são entradas obrigatórias dele.

---

## Matriz requisito → AT

| Requisito | ATs |
|-----------|-----|
| REQ-501 | AT-501 |
| REQ-502 | AT-502 |
| REQ-503 | AT-503 |
| REQ-504 | AT-504 |
| REQ-505 | AT-505 |
| REQ-506 | AT-506 |
| REQ-507 | AT-507 |
| REQ-508 | AT-508 |
| REQ-509 | AT-509 |
| REQ-510 | AT-510 |
| REQ-511 | AT-511 |
| REQ-512 | AT-512 |
| REQ-513 | AT-513 |
| REQ-514 | AT-514 |
| REQ-515 | AT-523 |
| REQ-516 | AT-515 |
| REQ-517 | AT-516 |
| REQ-518 | AT-517 |
| REQ-519 | AT-518 |
| REQ-520 | AT-519 |
| REQ-521 | AT-520 |
| REQ-522 | AT-521 |
| REQ-523 | AT-522 |
| REQ-524 | AT-524 |
| REQ-525 | AT-525 |
| REQ-526 | AT-526 |
| REQ-527 | AT-527 |
| REQ-528 | AT-528 |
| REQ-529 | AT-529 |
| REQ-530 | AT-530 |
| REQ-531 | AT-531 |
| REQ-532 | AT-532 |
| REQ-533 | AT-533 |
| REQ-534 | AT-534 |
| REQ-535 | AT-535 |
| REQ-536 | AT-536 |
| REQ-537 | AT-537 |
| REQ-538 | AT-538 |
| REQ-539 | AT-539 |
| REQ-540 | AT-540 |
| REQ-541 | AT-541 |
| REQ-542 | AT-542 |
| REQ-543 | AT-543 |
| REQ-544 | AT-544 |
| REQ-545 | AT-545 |
| REQ-546 | AT-546 |
| REQ-547 | AT-547 |
| REQ-548 | AT-548 |
| REQ-549 | AT-549 |
| REQ-550 | AT-550 |
| REQ-551 | AT-551 |
| REQ-552 | AT-552 |
| REQ-553 | AT-553 |
| REQ-554 | AT-554 |
| REQ-555 | AT-555 |

---

## Revision History

| Version | Date | Author | Changes |
|---------|------|--------|---------|
| 1.0 | `2026-12-24` | `define-agent` | Versão inicial |
| 1.1 | `2026-12-24` | orquestrador | `REQ-555`/`AT-555`: leitura de Git sem lock opcional |
| 1.2 | `2026-12-24` | `ship-agent` | Shipped and archived |

---

## Next Step

**Ready for:** `/design .agents/sdd/archive/R5-HARNESS-ADAPTERS/DEFINE_R5_HARNESS_ADAPTERS.md`
