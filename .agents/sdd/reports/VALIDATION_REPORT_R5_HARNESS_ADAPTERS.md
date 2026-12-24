# VALIDATION REPORT: R5-HARNESS-ADAPTERS

> Evidence-based quality gate verdict for SDD Phase 3.5.

## Document Control

| Attribute | Value |
|-----------|-------|
| Feature | R5-HARNESS-ADAPTERS |
| Generated At | 2026-12-24 |
| Rodada atual | 1 de no máximo 3 |
| Validation Score | **79,70/100** (cinco dimensões); 80,40/100 (três crews) |
| Verdict | **BLOCKED** |
| Recommended Artifact | `ROADMAP_R5_HARNESS_ADAPTERS.md` |
| Gate Owner | CouncilCrew |
| Source Artifacts | `DEFINE_R5_HARNESS_ADAPTERS.md`, `DESIGN_R5_HARNESS_ADAPTERS.md`, `BUILD_REPORT_R5_HARNESS_ADAPTERS.md` |

## Executive Summary

A rodada 1 está **BLOCKED**: há 1 CRITICAL (execução de binário plantado no projeto), 1 HIGH (guarda UNC contornável), 12 MEDIUM e 12 LOW; o AT-533 não tem prova (o teste exige o contrário) e a dimensão Segurança está em 60 (abaixo de 70). Os gates `verify` e `verify:pack` passaram, mas não no SHA final, e não existe uma execução única do `e2e:hosts` com exit 0.

| Decision Item | Result |
|---------------|--------|
| Production readiness | Não pronto |
| Runbook eligibility | Não (há CRITICAL) |
| Roadmap eligibility | Sim |
| Blocking issues | 2 (DEL-R5-01, DEL-R5-02), mais o AT-533 sem prova |

---

## Rodada 1

### SHA e gates

SHA avaliado: `01a24c561f7452e0e7aad5dc4118bdfa8ec85086`, branch `r5-harness-adapters`. `verify`, `verify:pack` e `e2e:hosts` rodaram no commit `3f19df8`; o `01a24c5` muda só `scripts/e2e/antigravity.mjs` e o BUILD_REPORT (`git diff --stat 3f19df8 01a24c5`: 2 arquivos, +7/-4). A CouncilCrew não rodou os gates de novo; os números vêm dos logs.

| Gate | Resultado real |
|------|----------------|
| `npm run verify` | exit 0 (em `3f19df8`): 55 arquivos, 601 testes; `hook run` a frio entre 265 e 276 ms nos 4 hosts |
| `npm run verify:pack` | exit 0 (em `3f19df8`): 349 arquivos, 15 schemas, 15/15 grupos de CLI, 24 smokes |
| `npm run e2e:hosts`, execução conjunta | **exit 1** (em `3f19df8`) |
| — claude 2.1.358 | PASS, 32/32, 3 chamadas; install-proof PASS |
| — codex 0.172.0 | PASS, 32/32, 3 chamadas; install-proof PASS |
| — copilot 1.0.129 | PASS, 48/48, 2 chamadas; install-proof PASS |
| — antigravity 1.6.4 | **INCONCLUSIVE**, 30/32, 3 chamadas (o modelo encerrou o turno sem chamar a ferramenta); install-proof PASS |
| Antigravity, repetição isolada (script de `01a24c5`) | PASS, 3 chamadas. **Só passou na repetição isolada** |
| Arquivos globais de hooks | SHA-256 iguais antes e depois; nenhum hook do Aether no repositório |

Uma execução única dos 4 hosts com exit 0 continua exigida no commit final (Fase 4).

### Notas por crew

| Crew | Peso | Nota | Itens | Aritmética conferida |
|------|:---:|:---:|-------|----------------------|
| SpecCrew | 40% | 87 | objetivo 21/25; requisitos 30/35; ATs 22/25; bordas 14/15 | Sim: cada desconto tem achado |
| CodeCrew | 35% | 80 | aderência 24/30; caminho crítico 22/25; tipagem/erros 17/25; testes 17/20 | Sim |
| DeliveryCrew | 25% | 70,4 | Segurança 60 (20+16+5+19); Operação 86 (25+20+24+17) | Sim: 60×0,60 + 86×0,40 = 70,4 |

A CouncilCrew não mudou nenhuma nota. O segundo vetor do DEL-R5-01 é o mesmo defeito, já descontado.

### Notas por dimensão

| Dimensão | Peso | Nota | Gate (>= 90) |
|----------|:---:|:---:|:---:|
| Spec | 0,30 | 87 | não |
| Code | 0,25 | 80 | não |
| Arquitetura (24/30) | 0,20 | 80 | não |
| Segurança | 0,15 | 60 | não, **abaixo de 70** |
| Operação | 0,10 | 86 | não |

### Conta (saída do `node`)

```text
Delivery = 60*0.60 + 86*0.40 = 70.40
Arquitetura = 24/30*100 = 80.00
Três crews = 87*0.40 + 80*0.35 + 70.4*0.25 = 80.40
Cinco dimensões = 87*0.30 + 80*0.25 + 80*0.20 + 60*0.15 + 86*0.10 = 79.70
```

### Achados consolidados

30 achados das crews, 4 pares duplicados, **26 achados**: 1 CRITICAL, 1 HIGH, 12 MEDIUM, 12 LOW.

| ID principal | Duplicata | Severidade final | arquivo:linha | Cenário | Correção | Conferência | Situação |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| DEL-R5-01 | — | **CRITICAL** | `src/adapters/hosts/shared/host-process.ts:44`, `:76-82`; `src/application/host-install.ts` `detectVersion`; `adapters/hosts/codex/installer.ts` `trustStatus` | Binário plantado no projeto roda com os privilégios do usuário: (a) `taskkill.exe`, chamado pelo nome, no `host status` com Codex; (b) `node.exe`, resolvido pelo `cmd.exe` ao rodar o shim `.cmd` do npm, em `detect` (cwd do usuário) e em `status` (cwd = `--root`) | Caminho absoluto de `System32\taskkill.exe` e `NoDefaultCurrentDirectoryInExePath=1` no ambiente de todo filho | Reproduzido (os dois vetores) | ABERTO |
| DEL-R5-02 | — | **HIGH** | `src/contracts/path-safety.ts:10-26`; `src/adapters/hosts/shared/output-source.ts:36-43` | `/\host\share` passa pela guarda UNC; `resolve` vira `\\host\share` e o leitor faz `lstat` (SMB), a partir de um aviso "Saved to:" imitável no Copilot | Em win32 recusar `^[\\/]{2}`, reaplicar após `resolve` e exigir contenção léxica antes de qualquer `fs` | Reproduzido (guarda e leitor, só loopback) | ABERTO |
| SPEC-R5-01 | CODE-R5-02 | MEDIUM | `src/application/host-install.ts:690-692`, `:158` | `~/.claude` é junction: `host status` (um host ou os 4) sai com exit 2, mesmo com instalação só de projeto | Montar o layout de usuário só sem manifesto de projeto; erro por host vira warning | Reproduzido | ABERTO |
| SPEC-R5-02 | — | MEDIUM | `src/application/hook-run.ts:383-391`; `tests/unit/hook-run.test.ts:560-566`, `:793`; `adapters/hosts/antigravity/index.ts:52`; `docs/guides/agent-hosts.md:214`; matriz `:74` | `pre.model` com marcador de compactação reinjeta o bloco L0 inteiro; a nota da matriz e o guia dizem outra coisa | Decisão do orquestrador: em `pre.model` só observar; nota e reinjeção ficam pendentes para o próximo `pre.prompt` ou `session.start` | Lido (código e teste) | ABERTO |
| SPEC-R5-03 | — | MEDIUM | `docs/guides/agent-hosts.md:157` | Exemplo expira em `2027-01-01`; copiado depois disso com `--enforce` e `active`, toda ferramenta é negada | Data distante e claramente fictícia, e dizer que `expires_at` precisa ser futuro | Lido | ABERTO |
| SPEC-R5-04 | — | MEDIUM | `src/application/host-install.ts:721-724`; `src/ports/host-bridge.ts` `EventCapability` | `status` não informa a versão provada; versão não provada e reinstalada não gera aviso | Expor `proven_versions` e o warning `unverified_host_version` | Reproduzido (saída do `status` sem os campos) | ABERTO |
| CODE-R5-01 | DEL-R5-04 | MEDIUM | `src/application/hook-run.ts:241-261` | Um JSON quebrado qualquer em `providers/` desliga o `--enforce` com autorização revogada válida | Ler arquivo a arquivo; só falhar aberto quando o ilegível impede achar a autorização do escopo | Reproduzido | ABERTO |
| CODE-R5-03 | — | MEDIUM | `src/domain/hook-policy.ts:40-55`, `:141`; `tests/unit/hook-run.test.ts:240-250` | Item omitido por limite nunca mais é entregue, mesmo com orçamento livre (contra DESIGN: "só o que coube é marcado") | Marcar `omitted:` só o item que não cabe sozinho | Reproduzido | ABERTO |
| CODE-R5-05 | — | MEDIUM | `src/application/host-install.ts:391-399` | Hook apagado pelo usuário: `plan` diz `modify` com diff vazio e o `install` muda o arquivo | Calcular o diff contra o arquivo atual | Reproduzido | ABERTO |
| DEL-R5-03 | — | MEDIUM | `src/domain/json-edit.ts:45`; `src/application/host-install.ts:187`; `src/application/hook-run.ts:284` e o leitor de providers | Trecho do arquivo com segredo vai para `stderr`, erro da CLI e `hooks.ndjson` | Reportar só posição; descartar o trecho do `JSON.parse` | Reproduzido (`plan` e `hook run`) | ABERTO |
| DEL-R5-05 | CODE-R5-04 | MEDIUM | `src/application/host-install.ts:680-750` | `enforce_active: true` sem autorização ou com ela ilegível (contra DESIGN C-04, guia e runbook §3) | `status` valida a autorização do escopo, avisa e zera `enforce_active` | Reproduzido | ABERTO |
| DEL-R5-06 | — | MEDIUM | `src/application/host-install.ts:217-227` | Manifesto trazido por um clone, com `config.path` relativo: `uninstall` grava o conteúdo do atacante (um hook) | Exigir caminhos absolutos, `root` igual, sem UNC; recusar manifesto rastreado pelo Git | Reproduzido | ABERTO |
| DEL-R5-07 | — | MEDIUM | `src/application/host-install.ts:136-161` | `install` de "projeto" rodado no home grava a configuração global do Codex | Recusar `root` = home (ou alvo igual ao alvo de usuário) e indicar `--scope user` | Reproduzido (home falso) | ABERTO |
| DEL-R5-08 | — | MEDIUM | `RUNBOOK_R5_HARNESS_ADAPTERS.md` §5 (linha 60); `host-install.ts` `installHost` | O comando de atualização do §5 remove o `--enforce` sem aviso | §5 com as mesmas flags; `install` avisa `enforce_removed` | Reproduzido (`enforce:false`, sem warning) | ABERTO |
| SPEC-R5-05 | — | LOW | `src/cli/hook-entry.ts:241-256` (função `report`, ~186-202) | `--scope user`: falhas iniciais não vão para a telemetria | Usar a raiz do payload quando conhecida, ou a do home | Reproduzido | ABERTO |
| SPEC-R5-06 | CODE-R5-12 | LOW | `tests/fixtures/hosts/antigravity/1.6.4/` | Versão declarada sem fixtures; tradutor testado com 1.5.32 | Gravar o stdin no E2E e versionar `1.6.4/` | Lido | ABERTO |
| CODE-R5-06 | — | LOW | `src/application/host-install.ts:232-245`, `:361` | Permissão de terceiro que cita o hook bloqueia o `install` (exit 6) | Procurar o marcador só em `hooks` | Reproduzido | ABERTO |
| CODE-R5-07 | — | LOW | `src/application/host-install.ts:418-425` | Dois concorrentes retomam o mesmo lock velho (TOCTOU) | Token no lock e reconferência | Lido | ABERTO |
| CODE-R5-08 | — | LOW | `src/application/host-install.ts:598-650` | `uninstall` não relê antes de gravar; perde edição concorrente | Mesma comparação do `install` | Lido | ABERTO |
| CODE-R5-09 | — | LOW | `src/domain/hook-policy.ts:3`; `src/application/host-install.ts:5-19` | Domínio importa de `ports/`; aplicação faz I/O direto (em `master`, nenhum arquivo de `application` importa `node:fs`) | Tipos no domínio; porta de arquivos | Lido (conferido com `git grep` em `master`) | ABERTO |
| CODE-R5-10 | — | LOW | `src/adapters/hosts/*/installer.ts` e `translator.ts` | Duplicação entre os 4 adapters | Helpers em `hosts/shared/` | Lido pela CodeCrew; não refiz o inventário | ABERTO |
| CODE-R5-11 | — | LOW | `src/adapters/sqlite/hook-state-store.ts` | `consumeNote` e `BEGIN IMMEDIATE` sem teste que os prenda | Teste do store com duas conexões | `grep` confirma que nenhum teste cita `consumeNote`; não repeti os mutantes | ABERTO |
| DEL-R5-09 | — | LOW | `host-install.ts:226`; `RUNBOOK` §8 | Projeto movido: `install`/`uninstall` exit 6 e o §8 usa o caminho antigo | Aceitar manifesto quando só a raiz mudou, ou documentar | Reproduzido | ABERTO |
| DEL-R5-10 | — | LOW | `src/cli/hook-entry.ts`; `adapters/hosts/shared/payload.ts:12` | 10,2 MB de objetos vazios estoura o prazo de 1500 ms (3451 ms aqui) | Teto menor para JSON não textual, ou documentar | Reproduzido | ABERTO |
| DEL-R5-11 | — | LOW | `docs/reference/security.md:37-54` | Não avisa que providers e banco vindos de um clone são usados | Parágrafo de aviso | Lido | ABERTO |
| DEL-R5-12 | — | LOW | `src/application/host-install.ts:325`, `:506` | Relatório diz `enforce: true` com o bloqueio não instalado | Campo `enforce_active` | Reproduzido | ABERTO |

Notas de conferência:
- DEL-R5-01 ficou maior que o relatado. O vetor `node.exe` era suposição não reproduzida da DeliveryCrew; reproduzi com um shim no formato do npm, e o `codex.cmd` instalado nesta máquina usa `node` pelo nome quando não há `node.exe` ao lado. O vetor vale quando `NoDefaultCurrentDirectoryInExePath` não está definida (o padrão do Windows; o Claude Code a define, por isso os gates não mostram). Com a variável em `1`, o `taskkill.exe` plantado não rodou.
- DEL-R5-02: não capturei tráfego nem autenticação SMB. Fica HIGH, não CRITICAL, porque o vazamento de hash não foi demonstrado. `docs/reference/security.md:45` promete que o arquivo fora da pasta do host não é lido.
- SPEC-R5-02: vale a decisão fechada da seção 3 do GOAL (decisão do orquestrador). O DESIGN, que previa injeção em `pre.model`, precisa ser corrigido junto.

### Descartados ou rebaixados

Nenhum achado foi descartado nem rebaixado.

Ajustes de cobertura em relação às crews, sem mudar nota:
- A SpecCrew marcou 51 DELIVERED e 4 PARTIAL; a consolidação dá 45 e 10, porque soma os requisitos afetados por achados das outras crews (502, 526, 528, 536, 537, 547).
- A DeliveryCrew marcou REQ-551..553 como PARTIAL só por esperarem o SHIPPED. O requisito fica DELIVERED até a Fase 3.5 e o AT fica PENDENTE (o pacote diz que o SHIPPED é Fase 4, não é achado).

### Cobertura dos 55 REQ e 55 AT

REQ: 45 DELIVERED, 10 PARTIAL, 0 MISSING. AT: 49 PROVADO, 1 SEM PROVA, 1 PARCIAL, 1 PROVADO com ressalva, 3 PENDENTE (Fase 4).

As provas `arquivo:linha` (no máximo duas por AT) vêm da rastreabilidade do BUILD_REPORT e do julgamento da SpecCrew; a CouncilCrew abriu só os testes ligados a achados. Arquivo e linha de cada REQ no código estão na tabela do parecer SpecCrew.

| REQ | Situação | Achado | AT | Prova do AT | Situação do AT |
| :-- | :-- | :-- | :-- | :-- | :-- |
| 501 | DELIVERED | — | 501 | `host-install.test.ts:126` | PROVADO |
| 502 | PARTIAL | CODE-R5-05 | 502 | `host-harness.ts:308`, `host-install.test.ts:164` | PROVADO |
| 503 | DELIVERED | — | 503 | `host-harness.ts:315`, `host-antigravity.test.ts:177` | PROVADO |
| 504 | DELIVERED | — | 504 | `host-harness.ts:323`, `host-install.test.ts:188` | PROVADO |
| 505 | DELIVERED | — | 505 | `host-harness.ts:333`, `host-install.test.ts:196` | PROVADO |
| 506 | DELIVERED | — | 506 | `host-harness.ts:352`, `host-install.test.ts:223` | PROVADO |
| 507 | PARTIAL | SPEC-R5-01, SPEC-R5-04, DEL-R5-05 | 507 | `host-antigravity.test.ts:193`, `host-claude.test.ts:180` | PROVADO |
| 508 | DELIVERED | — | 508 | `host-harness.ts:399`, `host-install.test.ts:285` | PROVADO |
| 509 | DELIVERED | — | 509 | `r3-schemas.test.ts:38`, `r5-schemas.test.ts:35` | PROVADO |
| 510 | DELIVERED | — | 510 | `host-harness.ts:374`, `host-install.test.ts:304` | PROVADO |
| 511 | DELIVERED | — | 511 | `host-harness.ts:384`, `host-install.test.ts:326` | PROVADO |
| 512 | DELIVERED | — | 512 | `host-harness.ts:364`, `host-install.test.ts:347` | PROVADO |
| 513 | DELIVERED | — | 513 | `host-install.test.ts:377` | PROVADO |
| 514 | DELIVERED | — | 514 | `host-install.test.ts:415` | PROVADO |
| 515 | DELIVERED | — | 523 | `host-antigravity.test.ts:43`, `host-claude.test.ts:33` | PROVADO |
| 516 | DELIVERED | — | 515 | `hook-entry.test.ts:165`, `host-antigravity.test.ts:205` | PROVADO |
| 517 | DELIVERED | — | 516 | `hook-entry.test.ts:171` | PROVADO |
| 518 | DELIVERED | — | 517 | `hook-entry.test.ts:179` | PROVADO |
| 519 | DELIVERED | — | 518 | `hook-entry.test.ts:188` | PROVADO |
| 520 | DELIVERED | — | 519 | `hook-entry.test.ts:341`, `host-coexistence.test.ts:619` | PROVADO |
| 521 | DELIVERED | — | 520 | `hook-run.test.ts:264` | PROVADO |
| 522 | DELIVERED | — | 521 | `hook-entry.test.ts:212` | PROVADO |
| 523 | DELIVERED | — | 522 | `hook-entry.test.ts:386`, `host-antigravity.test.ts:205` | PROVADO |
| 524 | DELIVERED | — | 524 | `hook-run.test.ts:164` | PROVADO |
| 525 | DELIVERED | — | 525 | `host-copilot.test.ts:175`, `hook-run.test.ts:164` | PROVADO |
| 526 | PARTIAL | CODE-R5-03 | 526 | `hook-run.test.ts:164` | PROVADO |
| 527 | DELIVERED | — | 527 | `host-claude.test.ts:215`, `host-codex.test.ts:263` | PROVADO |
| 528 | PARTIAL | CODE-R5-01 | 528 | `host-antigravity.test.ts:237`, `host-claude.test.ts:226` | PROVADO |
| 529 | DELIVERED | — | 529 | `host-antigravity.test.ts:249`, `host-claude.test.ts:256` | PROVADO |
| 530 | DELIVERED | — | 530 | `hook-run.test.ts:375`, `host-antigravity.test.ts:123` | PROVADO |
| 531 | DELIVERED | — | 531 | `host-claude.test.ts:354`, `host-codex.test.ts:316` | PROVADO |
| 532 | DELIVERED | — | 532 | `host-claude.test.ts:354`, `host-codex.test.ts:316` | PROVADO |
| 533 | PARTIAL | SPEC-R5-02 | 533 | `hook-run.test.ts:499`, `host-antigravity.test.ts:205` (o teste exige injeção em `pre.model` (SPEC-R5-02)) | **SEM PROVA** |
| 534 | DELIVERED | — | 534 | `host-coexistence.test.ts:378` | PROVADO |
| 535 | DELIVERED | — | 535 | `hook-entry.test.ts:411`, `host-antigravity.test.ts:278` | PROVADO |
| 536 | PARTIAL | DEL-R5-07 | 536 | `host-coexistence.test.ts:662`, `hook-run.test.ts:571` | PROVADO |
| 537 | PARTIAL | DEL-R5-03 | 537 | `hook-entry.test.ts:443`, `hook-run.test.ts:456` | PROVADO |
| 538 | PARTIAL | SPEC-R5-05 | 538 | `hook-run.test.ts:673` | PROVADO |
| 539 | DELIVERED | — | 539 | `host-harness.ts:45` | PROVADO |
| 540 | DELIVERED | — | 540 | `hook-entry.test.ts:361`, `host-coexistence.test.ts:818` | PROVADO |
| 541 | PARTIAL | SPEC-R5-06 | 541 | `host-matrix.test.ts:2` (Antigravity usa fixture 1.5.32 (SPEC-R5-06)) | **PARCIAL** |
| 542 | DELIVERED | — | 542 | `e2e-hosts.test.ts:130` (uma linha por host; execução conjunta saiu com exit 1) | PROVADO com ressalva |
| 543 | DELIVERED | — | 543 | `e2e-hosts.test.ts:177`, `e2e-lib.test.ts:91` | PROVADO |
| 544 | DELIVERED | — | 544 | `e2e-hosts.test.ts:189`, `e2e-lib.test.ts:118` | PROVADO |
| 545 | DELIVERED | — | 545 | `e2e-hosts.test.ts:210` (ordem dos commits: `288f999` antes de `de22c8b`) | PROVADO |
| 546 | DELIVERED | — | 546 | `e2e-hosts.test.ts:210`, `e2e-lib.test.ts:186` (digests iguais no e2e-hosts.log) | PROVADO |
| 547 | PARTIAL | DEL-R5-08, DEL-R5-09, SPEC-R5-03 | 547 | `host-matrix.test.ts:3` | PROVADO |
| 548 | DELIVERED | — | 548 | `r5-hygiene.test.ts:49` | PROVADO |
| 549 | DELIVERED | — | 549 | `r5-hygiene.test.ts:77` | PROVADO |
| 550 | DELIVERED | — | 550 | `r5-hygiene.test.ts:119` | PROVADO |
| 551 | DELIVERED | — | 551 | `r5-hygiene.test.ts:176` (teste lê o BUILD_REPORT; o SHIPPED não existe) | PENDENTE (Fase 4) |
| 552 | DELIVERED | — | 552 | `r5-hygiene.test.ts:177` (idem) | PENDENTE (Fase 4) |
| 553 | DELIVERED | — | 553 | `r5-hygiene.test.ts:178` (idem) | PENDENTE (Fase 4) |
| 554 | DELIVERED | — | 554 | `cli.test.ts:66`, `r5-hygiene.test.ts:193` | PROVADO |
| 555 | DELIVERED | — | 555 | `r5-hygiene.test.ts:223` | PROVADO |

### Manifesto do DESIGN x o que existe

- 90 linhas no File Manifest, 87 arquivos distintos. Faltando no disco: nenhum. Listados e não alterados: nenhum.
- Fora do manifesto (11, mais 92 fixtures em `tests/fixtures/hosts/`): `.agents/sdd/features/DEFINE_R5_HARNESS_ADAPTERS.md`, `.agents/sdd/features/DESIGN_R5_HARNESS_ADAPTERS.md`, `.agents/sdd/features/GOAL_R5_HARNESS_ADAPTERS.md`, `.agents/sdd/reports/BUILD_REPORT_R5_HARNESS_ADAPTERS.md`, `design/ADR-006-host-adapters-and-lifecycle-hooks.md`, `docs/getting-started/installation.md`, `docs/index.md`, `docs/project/contributing.md`, `mkdocs.yml`, `tests/unit/e2e-hosts.test.ts`, `vitest.config.ts`.
- São artefatos do SDD, ADR, matriz, docs de navegação, um teste e `vitest.config.ts` (limita workers). Nenhum preocupante.

### O que não foi conferido

Hosts reais (proibido chamar); tráfego SMB; Linux e macOS; CI; queda de processo no meio do `install`; symlink de arquivo; mutantes da CodeCrew; fuzz de 600 mil documentos; digests globais (só pelo log). O `git` chamado pelo nome em `git-freshness.ts` é anterior ao round; tentei um `git.exe` plantado numa das funções e ele não rodou, então não é achado.

### Veredito da rodada 1

**BLOCKED.** Há CRITICAL e HIGH, um AT sem prova (AT-533) e uma dimensão abaixo de 70 (Segurança, 60). Voltar ao build seguindo o ROADMAP.

---

## Rodada 2

_Não executada._ Preencher com: SHA, gates, crews que voltaram, notas, conta, situação de cada achado da tabela (FECHADO com prova ou ABERTO), achados novos e veredito.

## Rodada 3

_Não executada._ Mesma estrutura. É a última rodada permitida (GOAL, seção 5).

---

## Gate Criteria (rodada 1)

| Gate | Pass Condition | Result | Evidence |
|------|----------------|--------|----------|
| Specification alignment | Requisitos do DEFINE rastreáveis e atendidos | FALHOU | 10 PARTIAL; AT-533 sem prova |
| Architecture fidelity | Segue o DESIGN | FALHOU | 80/100 |
| Code quality | Lint, tipos, testes, manutenção | FALHOU | 80/100, apesar de `verify` verde |
| Security and DevOps | Sem defeito de segurança aberto | FALHOU | DEL-R5-01, DEL-R5-02 |
| Production readiness | Rollback e diagnóstico definidos | FALHOU | 86/100 |

## Critical Issues

| ID | Issue | Domain | Recommendation |
|----|-------|--------|----------------|
| DEL-R5-01 | Binário plantado no projeto é executado por `detect`/`status` | Segurança | ROADMAP item 1 |

## Evidence Register

| Evidence Type | Expected Source | Status | Notes |
|---------------|-----------------|--------|-------|
| Requirements | `DEFINE_R5_HARNESS_ADAPTERS.md` | Presente | 55 REQ, 55 AT |
| Architecture | `DESIGN_R5_HARNESS_ADAPTERS.md` | Presente | Linha de `pre.model` a corrigir |
| Build output | `BUILD_REPORT_R5_HARNESS_ADAPTERS.md` | Presente | Gates em `3f19df8` |
| Code tree | `git diff master...HEAD` | 190 arquivos, +19292/-269 | Nada faltando |
| Pareceres | SpecCrew, CodeCrew, DeliveryCrew | Presentes | Pasta temporária `validate-r1` da sessão; reproduções em `validate-r1/council` |

## Follow-up Actions

| Priority | Action | Exit Criteria |
|----------|--------|---------------|
| P1 | DEL-R5-01, DEL-R5-02 | Zero CRITICAL e HIGH |
| P2 | 12 MEDIUM e AT-533 | 5 dimensões >= 90 |
| P3 | 12 LOW | Corrigir ou levar ao backlog do SHIPPED |

## Audit Notes

Retrato do SHA `01a24c5`. A CouncilCrew não alterou código, não fez commit, não chamou host real e só escreveu este relatório, o ROADMAP e arquivos temporários.
