# VALIDATION REPORT: R5-HARNESS-ADAPTERS

> Evidence-based quality gate verdict for SDD Phase 3.5.

## Document Control

| Attribute | Value |
|-----------|-------|
| Feature | R5-HARNESS-ADAPTERS |
| Generated At | 2026-12-24 |
| Rodada atual | Conferência extra, pós-rodada 3, autorizada pelo usuário (SHA `d42f2db`) |
| Validation Score | **96,48/100** (cinco dimensões); 96,25/100 (três crews) |
| Verdict | **PASS** |
| Recommended Artifact | `RUNBOOK_R5_HARNESS_ADAPTERS.md` |
| Gate Owner | CouncilCrew |
| Source Artifacts | `DEFINE_R5_HARNESS_ADAPTERS.md`, `DESIGN_R5_HARNESS_ADAPTERS.md`, `BUILD_REPORT_R5_HARNESS_ADAPTERS.md` |

## Executive Summary

O estado final é **PASS**: a conferência extra fechou o DEL-R5-18; há 0 CRITICAL, 0 HIGH, 0 MEDIUM e 10 LOW abertos, as cinco dimensões >= 90 e todos os AT com prova. A conferência está **além das 3 rodadas do plano** e foi autorizada pelo usuário: a rodada 3 terminou CONDITIONAL e parou o goal pela seção 8 do GOAL. A SpecCrew não voltou; a nota Spec é a da rodada 3 (`33d8397`). Ver "Conferência extra (pós-rodada 3)".

| Decision Item | Result |
|---------------|--------|
| Production readiness | Sim, com 10 LOW no backlog |
| Runbook eligibility | Sim; o bloco "cópia independente" (§6) omite o `--enforce` (DEL-R5-22) |
| Roadmap eligibility | Só como backlog dos LOW |
| Blocking issues | Nenhum |

As seções "Rodada 1", "Rodada 2" e "Rodada 3" são histórico: notas, veredito e cobertura são dos SHAs `01a24c5`, `7e7b6d7` e `33d8397`. A coluna "Situação" da rodada 2 é a do fim daquela rodada. Resumo da rodada 3: CONDITIONAL, 96,58 (cinco dimensões), 96,45 (três crews), 1 MEDIUM (DEL-R5-18) e 7 LOW.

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
| DEL-R5-01 | — | **CRITICAL** | `src/adapters/hosts/shared/host-process.ts:44`, `:76-82`; `src/application/host-install.ts` `detectVersion`; `adapters/hosts/codex/installer.ts` `trustStatus` | Binário plantado no projeto roda com os privilégios do usuário: (a) `taskkill.exe`, chamado pelo nome, no `host status` com Codex; (b) `node.exe`, resolvido pelo `cmd.exe` ao rodar o shim `.cmd` do npm, em `detect` (cwd do usuário) e em `status` (cwd = `--root`) | Caminho absoluto de `System32\taskkill.exe` e `NoDefaultCurrentDirectoryInExePath=1` no ambiente de todo filho | Reproduzido (os dois vetores) | **FECHADO** (R2): binários plantados sem a variável: detect, install, status, uninstall não os rodam; o controle sem mitigação roda (council `r1.mjs`; DeliveryCrew) |
| DEL-R5-02 | — | **HIGH** | `src/contracts/path-safety.ts:10-26`; `src/adapters/hosts/shared/output-source.ts:36-43` | `/\host\share` passa pela guarda UNC; `resolve` vira `\\host\share` e o leitor faz `lstat` (SMB), a partir de um aviso "Saved to:" imitável no Copilot | Em win32 recusar `^[\\/]{2}`, reaplicar após `resolve` e exigir contenção léxica antes de qualquer `fs` | Reproduzido (guarda e leitor, só loopback) | **FECHADO** (R2): 4 grafias mistas dão UNC; leitor responde `unc_path` (council `r1.mjs`; DeliveryCrew, 17 grafias) |
| SPEC-R5-01 | CODE-R5-02 | MEDIUM | `src/application/host-install.ts:690-692`, `:158` | `~/.claude` é junction: `host status` (um host ou os 4) sai com exit 2, mesmo com instalação só de projeto | Montar o layout de usuário só sem manifesto de projeto; erro por host vira warning | Reproduzido | **FECHADO** (R2): `~/.claude` junction: `status` sai 0 (council `r1.mjs`; SpecCrew, CodeCrew) |
| SPEC-R5-02 | — | MEDIUM | `src/application/hook-run.ts:383-391`; `tests/unit/hook-run.test.ts:560-566`, `:793`; `adapters/hosts/antigravity/index.ts:52`; `docs/guides/agent-hosts.md:214`; matriz `:74` | `pre.model` com marcador de compactação reinjeta o bloco L0 inteiro; a nota da matriz e o guia dizem outra coisa | Decisão do orquestrador: em `pre.model` só observar; nota e reinjeção ficam pendentes para o próximo `pre.prompt` ou `session.start` | Lido (código e teste) | **FECHADO** (R2): `pre.model` devolve vazio e o prompt seguinte entrega (SpecCrew; `hook-run.test.ts` 42/42) |
| SPEC-R5-03 | — | MEDIUM | `docs/guides/agent-hosts.md:157` | Exemplo expira em `2027-01-01`; copiado depois disso com `--enforce` e `active`, toda ferramenta é negada | Data distante e claramente fictícia, e dizer que `expires_at` precisa ser futuro | Lido | **FECHADO** (R2): guia com `2999-01-01` e aviso de futuro (council, lido); os JSON do guia passam (SpecCrew) |
| SPEC-R5-04 | — | MEDIUM | `src/application/host-install.ts:721-724`; `src/ports/host-bridge.ts` `EventCapability` | `status` não informa a versão provada; versão não provada e reinstalada não gera aviso | Expor `proven_versions` e o warning `unverified_host_version` | Reproduzido (saída do `status` sem os campos) | **FECHADO** (R2): `status` traz `proven_versions` (council `r1.mjs`); warning `unverified_host_version` (SpecCrew) |
| CODE-R5-01 | DEL-R5-04 | MEDIUM | `src/application/hook-run.ts:241-261` | Um JSON quebrado qualquer em `providers/` desliga o `--enforce` com autorização revogada válida | Ler arquivo a arquivo; só falhar aberto quando o ilegível impede achar a autorização do escopo | Reproduzido | **FECHADO** (R2): revogada + `notes.json` quebrado: `deny` (council `r1.mjs`). A correção criou o CODE-R5-13 |
| CODE-R5-03 | — | MEDIUM | `src/domain/hook-policy.ts:40-55`, `:141`; `tests/unit/hook-run.test.ts:240-250` | Item omitido por limite nunca mais é entregue, mesmo com orçamento livre (contra DESIGN: "só o que coube é marcado") | Marcar `omitted:` só o item que não cabe sozinho | Reproduzido | **FECHADO** (R2): turno 2 entrega o segundo item (`hook-remediation.test.ts` 16/16; CodeCrew `omit.mjs`) |
| CODE-R5-05 | — | MEDIUM | `src/application/host-install.ts:391-399` | Hook apagado pelo usuário: `plan` diz `modify` com diff vazio e o `install` muda o arquivo | Calcular o diff contra o arquivo atual | Reproduzido | **FECHADO** (R2): `plan` traz `PreCompact` em `entries_added` (council `r3.mjs`) |
| DEL-R5-03 | — | MEDIUM | `src/domain/json-edit.ts:45`; `src/application/host-install.ts:187`; `src/application/hook-run.ts:284` e o leitor de providers | Trecho do arquivo com segredo vai para `stderr`, erro da CLI e `hooks.ndjson` | Reportar só posição; descartar o trecho do `JSON.parse` | Reproduzido (`plan` e `hook run`) | **FECHADO** (R2): config com segredo no `plan`: não vaza (council `r1.mjs`; DeliveryCrew). Comando anterior ao R5: DEL-R5-15 |
| DEL-R5-05 | CODE-R5-04 | MEDIUM | `src/application/host-install.ts:680-750` | `enforce_active: true` sem autorização ou com ela ilegível (contra DESIGN C-04, guia e runbook §3) | `status` valida a autorização do escopo, avisa e zera `enforce_active` | Reproduzido | **FECHADO** (R2): sem autorização: `enforce_active:false` + `authorization_missing` (council `r1.mjs`). Outro caso: DEL-R5-13 |
| DEL-R5-06 | — | MEDIUM | `src/application/host-install.ts:217-227` | Manifesto trazido por um clone, com `config.path` relativo: `uninstall` grava o conteúdo do atacante (um hook) | Exigir caminhos absolutos, `root` igual, sem UNC; recusar manifesto rastreado pelo Git | Reproduzido | **FECHADO** (R2): manifesto rastreado: `uninstall` exit 6 (council `r2.mjs`); relativo, UNC, root alheio (DeliveryCrew). Resíduo: DEL-R5-14 |
| DEL-R5-07 | — | MEDIUM | `src/application/host-install.ts:136-161` | `install` de "projeto" rodado no home grava a configuração global do Codex | Recusar `root` = home (ou alvo igual ao alvo de usuário) e indicar `--scope user` | Reproduzido (home falso) | **FECHADO** (R2): `install` no home: exit 2, nada gravado (council `r1.mjs`) |
| DEL-R5-08 | — | MEDIUM | `RUNBOOK_R5_HARNESS_ADAPTERS.md` §5 (linha 60); `host-install.ts` `installHost` | O comando de atualização do §5 remove o `--enforce` sem aviso | §5 com as mesmas flags; `install` avisa `enforce_removed` | Reproduzido (`enforce:false`, sem warning) | **FECHADO** (R2): `install` sem `--enforce` avisa `enforce_removed` (council `r1.mjs`) |
| SPEC-R5-05 | — | LOW | `src/cli/hook-entry.ts:241-256` (função `report`, ~186-202) | `--scope user`: falhas iniciais não vão para a telemetria | Usar a raiz do payload quando conhecida, ou a do home | Reproduzido | **FECHADO** (R2): falhas iniciais em `--scope user` geram NDJSON (SpecCrew) |
| SPEC-R5-06 | CODE-R5-12 | LOW | `tests/fixtures/hosts/antigravity/1.6.4/` | Versão declarada sem fixtures; tradutor testado com 1.5.32 | Gravar o stdin no E2E e versionar `1.6.4/` | Lido | **FECHADO** (R2): 13 fixtures em `antigravity/1.6.4/`; stdout reconstruído e declarado (SpecCrew, CodeCrew) |
| CODE-R5-06 | — | LOW | `src/application/host-install.ts:232-245`, `:361` | Permissão de terceiro que cita o hook bloqueia o `install` (exit 6) | Procurar o marcador só em `hooks` | Reproduzido | **FECHADO** (R2): permissão que cita o hook: exit 0 (CodeCrew `repro.mjs`) |
| CODE-R5-07 | — | LOW | `src/application/host-install.ts:418-425` | Dois concorrentes retomam o mesmo lock velho (TOCTOU) | Token no lock e reconferência | Lido | **FECHADO** (R2): cenário original sem sobreposição (council `lockc.mjs`, 300 rodadas). Resíduos: CODE-R5-14, CODE-R5-16 |
| CODE-R5-08 | — | LOW | `src/application/host-install.ts:598-650` | `uninstall` não relê antes de gravar; perde edição concorrente | Mesma comparação do `install` | Lido | **FECHADO** (R2): edição concorrente preservada (CodeCrew `r08.mjs`) |
| CODE-R5-09 | — | LOW | `src/domain/hook-policy.ts:3`; `src/application/host-install.ts:5-19` | Domínio importa de `ports/`; aplicação faz I/O direto (em `master`, nenhum arquivo de `application` importa `node:fs`) | Tipos no domínio; porta de arquivos | Lido (conferido com `git grep` em `master`) | **FECHADO** (R2): `architecture.test.ts` 3/3 (council); grep (CodeCrew) |
| CODE-R5-10 | — | LOW | `src/adapters/hosts/*/installer.ts` e `translator.ts` | Duplicação entre os 4 adapters | Helpers em `hosts/shared/` | Lido pela CodeCrew; não refiz o inventário | **FECHADO** (R2): helpers em `hosts/shared/` (CodeCrew; não refiz o inventário) |
| CODE-R5-11 | — | LOW | `src/adapters/sqlite/hook-state-store.ts` | `consumeNote` e `BEGIN IMMEDIATE` sem teste que os prenda | Teste do store com duas conexões | `grep` confirma que nenhum teste cita `consumeNote`; não repeti os mutantes | **FECHADO** (R2): mutantes de `consumeNote` e `DEFERRED` morrem (CodeCrew; não repeti) |
| DEL-R5-09 | — | LOW | `host-install.ts:226`; `RUNBOOK` §8 | Projeto movido: `install`/`uninstall` exit 6 e o §8 usa o caminho antigo | Aceitar manifesto quando só a raiz mudou, ou documentar | Reproduzido | **FECHADO** (R2): projeto renomeado: `uninstall` `edited` + `manifest_root_mismatch`, `install` 0 (council `r2.mjs`) |
| DEL-R5-10 | — | LOW | `src/cli/hook-entry.ts`; `adapters/hosts/shared/payload.ts:12` | 10,2 MB de objetos vazios estoura o prazo de 1500 ms (3451 ms aqui) | Teto menor para JSON não textual, ou documentar | Reproduzido | **FECHADO** (R2): `payload_too_complex` em 69 ms (DeliveryCrew; não repeti) |
| DEL-R5-11 | — | LOW | `docs/reference/security.md:37-54` | Não avisa que providers e banco vindos de um clone são usados | Parágrafo de aviso | Lido | **FECHADO** (R2): aviso de clone em `security.md` (DeliveryCrew) |
| DEL-R5-12 | — | LOW | `src/application/host-install.ts:325`, `:506` | Relatório diz `enforce: true` com o bloqueio não instalado | Campo `enforce_active` | Reproduzido | **FECHADO** (R2): versão não provada: `enforce_active:false` no relatório (DeliveryCrew) |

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

### SHA e gates

SHA avaliado: `7e7b6d752bcdf884c06d8a1a327d5cd646f3fa87`, branch `r5-harness-adapters`. A CouncilCrew não rodou os gates; os números vêm dos logs em `validate-r2/`.

| Gate | Resultado real |
|------|----------------|
| `npm run verify` | exit 0: 59 arquivos, 692 testes |
| `npm run verify:pack` | exit 0: 379 arquivos, 15 schemas, 15/15 grupos de CLI, 24 smokes |
| `npm run e2e:hosts`, execução única | exit 0: 4 hosts PASS (3, 3, 2 e 3 chamadas); digests globais iguais |
| Tentativa anterior, em `126d604` (`validate-r2/first/`) | **exit 1**: Codex 28/32 na chamada de compactação, porque o modelo limitou a própria saída e não encheu o contexto. O `7e7b6d7` muda só `scripts/e2e/codex.mjs` e o BUILD_REPORT |

### Notas por crew

| Crew | Peso | Nota | Itens |
|------|:---:|:---:|-------|
| SpecCrew | 40% | 97 | objetivo 24/25; requisitos 34/35; ATs 25/25; bordas 14/15 |
| CodeCrew | 35% | 92 | aderência 29/30; caminho crítico 23/25; tipagem/erros 22/25; testes 18/20 |
| DeliveryCrew | 25% | 95,2 | Segurança 96 (24+23+25+24); Operação 94 (28+21+25+20) |

A CouncilCrew não mudou nenhuma nota. Todo desconto tem achado.

### Notas por dimensão

| Dimensão | Peso | Nota | Gate (>= 90) |
|----------|:---:|:---:|:---:|
| Spec | 0,30 | 97 | sim |
| Code | 0,25 | 92 | sim |
| Arquitetura (29/30) | 0,20 | 96,67 | sim |
| Segurança | 0,15 | 96 | sim |
| Operação | 0,10 | 94 | sim |

### Conta (saída do `node`)

```text
Spec = 24+34+25+14 = 97
Code = 29+23+22+18 = 92
Seguranca = 24+23+25+24 = 96; Operacao = 28+21+25+20 = 94
Delivery = 96*0.60 + 94*0.40 = 95.20
Arquitetura = 29/30*100 = 96.67
Tres crews = 97*0.40 + 92*0.35 + 95.20*0.25 = 94.80
Cinco dimensoes = 97*0.30 + 92*0.25 + 96.67*0.20 + 96*0.15 + 94*0.10 = 95.23
```

### Achados da rodada 1

Os 26 consolidados (30 das crews) estão **FECHADOS**; a prova de cada um está na tabela da rodada 1. Amostra da CouncilCrew: o CRITICAL, o HIGH, CODE-R5-01, DEL-R5-03, 05, 07, 08, SPEC-R5-01 por reprodução própria sobre o `dist`; DEL-R5-06, 09 e CODE-R5-05 idem; os demais MEDIUM por teste ou leitura. Testes rodados em cópia, um arquivo por vez: `hook-remediation` 16, `hook-run` 42, `host-install-remediation` 35, `host-install` 27, `host-hook-remediation` 9, `host-antigravity` (integração) 27, `architecture` 3: todos passam.

### Achados novos

14 achados: 0 CRITICAL, 0 HIGH, **2 MEDIUM**, 12 LOW. Nenhuma duplicata: SPEC-R5-07, DEL-R5-14 e CODE-R5-17 tocam `isGitTracked`, mas são três defeitos diferentes (variável de ambiente, falha aberta, lugar do código) e se corrigem no mesmo item.

| ID | Severidade | arquivo:linha | Cenário | Conferência da CouncilCrew | Situação |
| :--- | :--- | :--- | :--- | :--- | :--- |
| CODE-R5-13 | **MEDIUM** | `src/application/hook-run.ts:447` | Com qualquer arquivo quebrado em `providers/`, uma revogação real não é anunciada enquanto o arquivo existir | Reproduzido (`r13.mjs`). Ver análise abaixo | ABERTO |
| DEL-R5-13 | **MEDIUM** | `src/application/host-install.ts:896` (e `:511`) | Codex com hooks não aprovados: `trust: pending` e `enforce_active: true`; nada é negado. Contraria o guia (`agent-hosts.md:167`) | Reproduzido (`r2.mjs`, codex falso) | ABERTO |
| DEL-R5-14 | LOW | `src/cli/commands/host.ts:62-75` | Sem git no PATH, "dubious ownership", índice corrompido ou pasta sem `.git`: manifesto hostil é aceito e `uninstall` grava um hook | Reproduzido nos 4 casos (`restored`, `INJETADO`) | ABERTO |
| DEL-R5-15 | LOW | `src/cli/shared.ts:352` | `contracts validate` imprime trecho do provider quebrado | Reproduzido (`Pa55w0rd` na saída). Código anterior ao R5, mas o guia o indica | ABERTO |
| DEL-R5-16 | LOW | `RUNBOOK` §3 | Faltam razões que o hook emite; o comando do `contracts validate` sai 2 sem `--schema` | Reproduzido (grep e exit 2) | ABERTO |
| DEL-R5-17 | LOW | `src/cli/provider-files.ts:27` | 101 arquivos em `providers/` desligam o `--enforce` com autorização revogada válida | Reproduzido (`PreToolUse` vazio) | ABERTO |
| SPEC-R5-07 | LOW | `src/cli/commands/host.ts:62-75` | `git ls-files` roda sem `GIT_OPTIONAL_LOCKS=0` (REQ-555) | Reproduzido (`OPTLOCKS=[]`). Ver nota de severidade | ABERTO |
| SPEC-R5-08 | LOW | `docs/guides/agent-hosts.md` (Troubleshooting) | Projeto movido: o guia manda apagar entradas à mão; o caminho é `uninstall` e `install` | Reproduzido (6, `edited`, 0) | ABERTO |
| SPEC-R5-09 | LOW | `src/application/host-install.ts:896` | Binário do claude regravado: `enforce_active:false` e o hook nega | Reproduzido (`r2.mjs`) | ABERTO |
| SPEC-R5-10 | LOW | `DESIGN` linha 478 | Faltam `proven_versions` e `consistency: UNKNOWN` | Lido | ABERTO |
| CODE-R5-14 | LOW | `src/adapters/hosts/shared/host-files.ts:90-105` | Retomada de lock órfão estoura `EPERM`/`ENOENT` cru | Reproduzido (44 erros crus em 150 rodadas de 6 processos; 0 sobreposições) | ABERTO |
| CODE-R5-15 | LOW | `src/domain/hook-policy.ts:128-150` | Item gigante sozinho, ou 400 remoções: nada é entregue nem avisado | Reproduzido (`r15.mjs`) | ABERTO |
| CODE-R5-16 | LOW | `tests/unit/` | Três correções sem teste que as prenda | Três mutantes sobrevivem em cópia (16+42, 35+27 passam) | ABERTO |
| CODE-R5-17 | LOW | `src/cli/provider-files.ts:16-58`; `commands/host.ts:62` | Leitor de providers duplicado e lógica de adapter na CLI | Lido (os dois leitores) | ABERTO |

**CODE-R5-13, análise.** A admissão **mantém** o item de um arquivo que quebra ou some: `reconcileContextItems` parte de todos os itens persistidos (`keepExisting`) e só tira por revogação ou dependência invalidada; o orçamento também pode despejar. Em `r13.mjs`, com o arquivo quebrado e depois apagado, a reinjeção após compactação ainda traz `contribution:mc-001`. Logo, a linha 447 só esconde remoções verdadeiras. Numa cópia com a linha desligada: a revogação aparece no turno seguinte, o arquivo quebrado não vira `removed:`, e `hook-remediation` (16) e `hook-run` (42) passam. A correção que preserva as duas garantias é apagar a supressão (e o campo `partial`). Junto: a frase do DESIGN (linha 538) e as duas do guia (linha 110) precisam mudar; a afirmação "o item ignorado falta na reinjeção" é **falsa** para sessão que já o admitiu. O item só falta em sessão nova.

**Nota de severidade do SPEC-R5-07.** REQ-555 é MUST e a letra não foi cumprida (REQ-555 fica PARTIAL). Não é HIGH porque o efeito que o requisito protege vale: medi que `git ls-files --error-unmatch` não reescreve `.git/index` (hash igual; `git status`, o controle, reescreve) e roda com `index.lock` presente. git 2.55.0.windows.3.

### Descartados ou rebaixados

Nenhum.

### Cobertura

REQ: 54 DELIVERED, 1 PARTIAL (REQ-555), 0 MISSING. Os 10 PARTIAL da rodada 1 estão DELIVERED, com as ressalvas dos achados acima (REQ-547: SPEC-R5-08 e DEL-R5-16). O CODE-R5-13 fere o C-06 do DESIGN, não o texto do REQ-526.

AT: 55 com prova (tabela por AT no parecer SpecCrew). AT-533, sem prova na rodada 1, agora está provado; AT-541 também. AT-551 a 553 provados pelo BUILD_REPORT; a parte do SHIPPED é Fase 4.

Manifesto do DESIGN (DeliveryCrew): nada faltando; 221 arquivos, +21942/-283; extras são artefatos do SDD, docs, testes e duas correções. Não refiz a comparação.

### O que não foi conferido

Hosts reais; Linux e macOS (inclusive `root: /proc/self/cwd` do DEL-R5-14); CI; SMB; queda no meio do `install`; suíte completa e gates (só logs); latência; mutantes de `consumeNote` e `DEFERRED`; fuzz do splice; tabela REQ -> arquivo:linha linha a linha.

### Veredito da rodada 2

**CONDITIONAL.** Sem CRITICAL nem HIGH e com as cinco dimensões >= 90, mas com 2 MEDIUM. Seguir o ROADMAP, seção "Rodada 2".

## Rodada 3

### SHA e gates

SHA avaliado: `33d8397f414fada4c59cd91e1c66c38df79d8813`, branch `r5-harness-adapters` (correções da rodada 2: `git diff 61a33ef..HEAD`, 23 arquivos, +1269/-342). A CouncilCrew não rodou os gates; os números vêm dos logs em `validate-r3/`.

| Gate | Resultado real |
|------|----------------|
| `npm run verify` | exit 0: 61 arquivos, 750 testes; `hook run` a frio 266 a 279 ms nos 4 hosts |
| `npm run verify:pack` | exit 0: 388 arquivos, 15 schemas, 15/15 grupos de CLI, 24 smokes |
| `npm run e2e:hosts`, execução única | exit 0: 4 hosts PASS |
| — claude 2.1.358 | 32/32, 3 chamadas; install-proof PASS |
| — codex 0.172.0 | 32/32, 3 chamadas; install-proof PASS |
| — copilot 1.0.129 | 48/48, 2 chamadas; install-proof PASS (compactação só em host-stub) |
| — antigravity 1.6.4 | 32/32, 3 chamadas; install-proof PASS |
| Arquivos globais de hooks | SHA-256 iguais antes e depois; nenhum hook do Aether no repositório |

### Notas por crew

| Crew | Peso | Nota | Itens |
|------|:---:|:---:|-------|
| SpecCrew | 40% | 98 | objetivo 24/25; requisitos 35/35; ATs 25/25; bordas 14/15 |
| CodeCrew | 35% | 94 | aderência 29/30; caminho crítico 24/25; tipagem/erros 23/25; testes 18/20 |
| DeliveryCrew | 25% | 97,4 | Segurança 99 (25+24+25+25); Operação 95 (26+24+25+20) |

A CouncilCrew **não mudou nenhuma nota**: nenhum achado foi descartado nem reclassificado, e cada duplicata desconta uma vez em dimensões diferentes (ver "Arbitragem"). Todo desconto tem achado.

### Notas por dimensão

| Dimensão | Peso | Nota | Gate (>= 90) |
|----------|:---:|:---:|:---:|
| Spec | 0,30 | 98 | sim |
| Code | 0,25 | 94 | sim |
| Arquitetura (29/30) | 0,20 | 96,67 | sim |
| Segurança | 0,15 | 99 | sim |
| Operação | 0,10 | 95 | sim |

### Conta (comando e saída)

```bash
node -e '
const s=24+35+25+14,c=29+24+23+18,seg=25+24+25+25,op=26+24+25+20,d=seg*0.6+op*0.4,a=29/30*100;
console.log(`Spec = 24+35+25+14 = ${s}\nCode = 29+24+23+18 = ${c}\nSeguranca = 25+24+25+25 = ${seg}; Operacao = 26+24+25+20 = ${op}\nDelivery = ${seg}*0.60 + ${op}*0.40 = ${d.toFixed(2)}\nArquitetura = 29/30*100 = ${a.toFixed(2)}\nTres crews = ${s}*0.40 + ${c}*0.35 + ${d.toFixed(2)}*0.25 = ${(s*.4+c*.35+d*.25).toFixed(2)}\nCinco dimensoes = ${s}*0.30 + ${c}*0.25 + ${a.toFixed(2)}*0.20 + ${seg}*0.15 + ${op}*0.10 = ${(s*.3+c*.25+a*.2+seg*.15+op*.1).toFixed(2)}`)'
```

```text
Spec = 24+35+25+14 = 98
Code = 29+24+23+18 = 94
Seguranca = 25+24+25+25 = 99; Operacao = 26+24+25+20 = 95
Delivery = 99*0.60 + 95*0.40 = 97.40
Arquitetura = 29/30*100 = 96.67
Tres crews = 98*0.40 + 94*0.35 + 97.40*0.25 = 96.45
Cinco dimensoes = 98*0.30 + 94*0.25 + 96.67*0.20 + 99*0.15 + 95*0.10 = 96.58
```

### Situação dos 14 achados da rodada 2

"Council" é a conferência própria da CouncilCrew; "crew" é a prova obtida pela crew da área, que não refiz.

| ID | Severidade | Situação | Prova |
| :--- | :--- | :--- | :--- |
| CODE-R5-13 | MEDIUM | **FECHADO** | Crew: supressão apagada, mutante que a recoloca falha. Council: teste "CODE-R5-13" passa |
| DEL-R5-13 | MEDIUM | **FECHADO** | Council: codex falso sem os hooks na lista: `install` e `status` com `enforce_active: false`, `enforce_pending_trust` |
| DEL-R5-14 | LOW | **FECHADO** no cenário original | Crew: sem git, "dubious ownership", índice corrompido e rastreado saem 6; nada injetado. Restam os contornos DEL-R5-19 |
| DEL-R5-15 | LOW | **FECHADO** | Crew |
| DEL-R5-16 | LOW | **FECHADO** | Crew; `host-enforce-mirror` roda os comandos impressos |
| DEL-R5-17 | LOW | **FECHADO** | Council: 101 arquivos + revogação: `deny` |
| SPEC-R5-07 (REQ-555) | LOW | **FECHADO** | Crew: `GIT_OPTIONAL_LOCKS=0`; Council: lido em `git-tracking.ts:25` |
| SPEC-R5-08 | LOW | **FECHADO** | Crew: guia cobre `root mismatch`. O procedimento documentado tem outro defeito, DEL-R5-18 |
| SPEC-R5-09 | LOW | **FECHADO** | Council: `host-enforce-mirror` 31/31 |
| SPEC-R5-10 | LOW | **FECHADO** | Council: DESIGN linha 478 |
| CODE-R5-14 | LOW | **PARCIAL** | Erros crus sumiram (crew). O TOCTOU do claim ficou mais estreito, não sumiu (Council reproduziu a janela por injeção) |
| CODE-R5-15 | LOW | **FECHADO** | Crew |
| CODE-R5-16 | LOW | **FECHADO** | Crew: os três mutantes morrem |
| CODE-R5-17 | LOW | **FECHADO** | Crew |

### Achados abertos

10 achados novos nas três crews, mais o resíduo do CODE-R5-14; 3 pares duplicados; **8 itens abertos**: 0 CRITICAL, 0 HIGH, **1 MEDIUM**, 7 LOW.

| ID | Severidade | arquivo:linha | Cenário | Evidência (CouncilCrew) | Correção | Origem |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| DEL-R5-18 | **MEDIUM** | `RUNBOOK_R5_HARNESS_ADAPTERS.md:81-88`; `docs/guides/agent-hosts.md:258`; `src/application/host-install.ts:299-321`, `:664` | Projeto renomeado; segue-se `uninstall` + `install`. O escopo padrão deriva do caminho e muda, os providers antigos ficam fora de escopo: a injeção para em silêncio e, com `--enforce`, toda ferramenta é negada | Reproduzido: `mv-4ac12327` -> `mv-renamed-84b9b2cd`; com `--enforce`, `deny scope_mismatch`; sem, `SessionStart` vazio. O `install` com `--enforce` avisa `authorization_out_of_scope`. O bloco do runbook omite `--enforce` e o escopo | Mandar anotar `scope` de `.aether/hosts/<host>.json` antes do `uninstall` e repetir `--workspace/--project/--role` e `--enforce`; ou o `uninstall` devolver o escopo antigo no relatório | DeliveryCrew |
| SPEC-R5-11 | LOW | `DESIGN_R5_HARNESS_ADAPTERS.md:445` | Diz que `host_binary_changed` zera `enforce_active`; em claude e copilot o campo segue `true` (e o hook nega). A linha 478 está certa | Lido; `host-enforce-mirror` cobre o comportamento | Restringir a frase a codex e antigravity | SpecCrew |
| CODE-R5-19 | LOW | `src/application/host-install.ts:957`; `src/adapters/fixture-providers/provider-files.ts:40` | Acima de 100 arquivos: sem `--enforce`, `status` diz `ok` sem `provider_files_over_limit` (`cli.md:368` e DESIGN:478 o anunciam sem condição). Com milhares, o que passa dos 500 ms não é lido nem registrado: revogação em arquivo sem `authorization` no nome não é aplicada | Reproduzido: 101 arquivos, aviso só com `--enforce`, telemetria `provider_unavailable` nos dois; 8000 arquivos: sem `deny`, `no_authorization` (721 ms) | Avisar no `status` sempre que há manifesto; registrar quantos ficaram sem ler | CodeCrew; = SPEC-R5-12 |
| DEL-R5-20 | LOW | `src/application/host-install.ts:242`, `:349`; `src/adapters/hosts/shared/git-tracking.ts:32-35` | `.git` sem `git` no PATH: o 1º `install --enforce` passa sem aviso sobre Git; depois `status` diz `installed: false`, `enforce_active: false`, `manifest_corrupt` enquanto o hook nega; `plan`, `install` e `uninstall` saem 6 | Reproduzido por inteiro | Mensagem própria ("não verificável: ponha o git no PATH"), sem chamar de corrompido; no 1º `install`, avisar ou recusar antes de escrever | DeliveryCrew; = SPEC-R5-13 |
| DEL-R5-19 | LOW | `src/application/host-install.ts:237`; `git-tracking.ts:25` | Dois contornos da guarda do manifesto: (a) `/./proc/self/cwd` ou `/tmp/../proc/self/cwd` passam pela recusa textual e o `scope` do manifesto é reaproveitado; (b) `GIT_DIR`, `GIT_LITERAL_PATHSPECS` ou `GIT_INDEX_FILE` alheios no ambiente fazem um manifesto rastreado virar `ok` | Reproduzido: (a) WSL, `plan` `action: none`, com `created_dirs: []`; (b) os três deram `consistency: ok` (sem eles, `tracked by Git`) | Normalizar o caminho antes de testar; limpar as variáveis `GIT_*` de repositório e pathspec na consulta | DeliveryCrew; (a) = CODE-R5-20 |
| CODE-R5-14 (resíduo) | LOW | `src/adapters/hosts/shared/host-files.ts:111-116` | Com lock e claim órfãos e 3+ processos, um apaga o claim recém-criado por outro; o comentário diz que não pode | Janela reproduzida injetando a concorrência em `unlinkSync`; dupla posse do lock não reproduzida | Retirar o claim velho por `rename` e conferir o conteúdo, ou corrigir o comentário e aceitar o risco | CodeCrew |
| CODE-R5-18 | LOW | `src/adapters/hosts/shared/host-files.ts:73`, `:87-95` | `.aether/hosts` sem permissão de escrita: `Another host operation holds …; try again.`, para sempre. Regressão da correção do CODE-R5-14 | Reproduzido: WSL `chmod 555` e Windows `icacls /deny` | `EPERM`/`EACCES` só é "ocupado" se o lock ou claim existir | CodeCrew |
| CODE-R5-21 | LOW | `src/domain/hook-policy.ts:158`; `provider-files.ts:32`, `:40` | Três comportamentos das correções sem teste: não marcar `omitted:` sem anúncio, priorizar `authorization`, prazo de leitura | Três mutantes em cópia sobrevivem (4 arquivos, 87/87) | Um teste para cada, com `Date.now` simulado no prazo | CodeCrew |

### Arbitragem

Severidade decidida só pelas definições da rubrica. Nada foi rebaixado, elevado nem descartado em relação às crews de origem.

- **DEL-R5-18 é MEDIUM.** Renomear ou mover a pasta é cenário plausível, e o caminho documentado leva ao resultado errado. Não é LOW por a correção poder ser só documental. Não é HIGH: exige mover o projeto. Não é CRITICAL ("bloqueado por engano em uso normal"): o bloqueio é o comportamento projetado para escopo divergente, exige `--enforce`, o `install` avisa e as flags de escopo desfazem.
- **CODE-R5-19 + SPEC-R5-12: LOW.** Passar de 100 arquivos de provider é borda; o limite é documentado e a telemetria registra `provider_unavailable`. A não leitura da revogação exige milhares de arquivos.
- **DEL-R5-20 + SPEC-R5-13: LOW.** Exige `.git` com `git` fora do PATH de quem roda a CLI. Falha fechada, e o erro do `status` é para o lado conservador (diz que não bloqueia, mas bloqueia).
- **DEL-R5-19 + CODE-R5-20: LOW.** Segurança tem precedência, por isso examinei MEDIUM. (a) exige manifesto forjado, pasta sem Git e POSIX; (b) exige manifesto rastreado e uma variável no ambiente da própria vítima. Nos dois, sobra escopo herdado; o `uninstall` segue restrito a comandos do Aether.
- **CODE-R5-18: LOW** (permissão negada na própria pasta do Aether é borda; o defeito é a mensagem). **CODE-R5-14: LOW** (duas quedas e três processos). **CODE-R5-21: LOW** (nenhum AT fica sem prova). **SPEC-R5-11: LOW** (texto).
- **Uniões e desconto duplo.** Cada par desconta uma vez por dimensão: CODE-R5-19 (Code e Arquitetura) e SPEC-R5-12 (Spec); DEL-R5-20 (Operação) e SPEC-R5-13 (Spec); DEL-R5-19 (Segurança) e CODE-R5-20 (Code). Nenhum ajuste de nota.
- **Pontos do orquestrador.** (a) `scope` reaproveitado sem Git: sem achado próprio; só se torna alcançável pelo DEL-R5-19(a). (b) DEL-R5-20. (c) CODE-R5-19. (d) resíduo do CODE-R5-14.

Observações sem desconto, não reproduzidas: no Codex, `trust` fica `pending` se qualquer hook estiver sem aprovação, então `enforce_active` pode ser `false` com o `PreToolUse` aprovado (CodeCrew, lido); o runbook §3 não tem linha para `render_unsupported`, `restore_blocked` e `no_authorization` (DeliveryCrew).

### Cobertura

REQ: 55 DELIVERED, 0 PARTIAL, 0 MISSING (tabela REQ -> arquivo:linha no parecer SpecCrew; linhas fora do diff conferidas por amostragem). REQ-555, PARTIAL na rodada 2, está entregue. Ressalva: REQ-547 (runbook e guia) carrega o DEL-R5-18.

AT: 55 com prova, 0 sem prova. Para os testes não alterados, a SpecCrew declara amostragem. AT-551 a 553 provados pelo BUILD_REPORT; a parte do SHIPPED é Fase 4.

Manifesto do DESIGN (DeliveryCrew): nada faltando; 226 arquivos, +23079/-363 contra `master`.

### O que não foi conferido

Hosts reais; macOS; no Linux só o manifesto `/proc` e a permissão negada; CI; SMB; queda no meio do `install`; dupla posse do lock; suíte completa e gates (só logs; a CouncilCrew rodou `host-enforce-mirror` 31/31, `r5-round2` 27/27 e, em cópia, `r5-round2`, `hook-run`, `hook-remediation` e a propriedade do control-plane, 87/87); latência; digests globais (só pelo log); tabela REQ -> arquivo:linha linha a linha.

### Veredito da rodada 3

**CONDITIONAL.** Sem CRITICAL nem HIGH, AT todos com prova e as cinco dimensões >= 90, mas com 1 MEDIUM (DEL-R5-18). PASS não foi atingido.

Era a última rodada. Pela seção 8 do GOAL ("a validação não passar em 3 rodadas"), o goal para e é relatado como `BLOCKED`; a Fase 4 não começa. Menor ação humana necessária: o usuário decidir entre (1) autorizar a correção do DEL-R5-18 e uma conferência fora do limite de 3 rodadas, ou (2) aceitar o DEL-R5-18 como risco registrado e liberar a Fase 4. Os 7 LOW vão para o backlog do SHIPPED ou são corrigidos junto.

---

## Conferência extra (pós-rodada 3)

**Está além das 3 rodadas do plano.** O usuário a autorizou (`corrige`) depois que a rodada 3 parou o goal pela seção 8 do GOAL, restrita ao DEL-R5-18. Voltaram a CodeCrew e a DeliveryCrew; **a SpecCrew não voltou**.

### SHA e gates

SHA avaliado: `d42f2dbec6fdf30f54e712dd74704e30768a1e80`. Mudança desde a rodada 3: `git diff f4e819c..HEAD`, 7 arquivos, +336/-18 (código: só `src/application/host-install.ts`; 1 arquivo de teste novo; guia, `cli.md`, RUNBOOK, DESIGN e BUILD_REPORT). A CouncilCrew não rodou os gates; os números vêm dos logs em `validate-r3x/`.

| Gate | Resultado real |
|------|----------------|
| `npm run verify` | exit 0: 62 arquivos, 791 testes; `hook run` a frio no run-gate: claude 266, codex 264, copilot 260, antigravity 306 ms |
| `npm run verify:pack` | exit 0: 388 arquivos, 15 schemas, 15/15 grupos de CLI, 24 smokes |
| `npm run e2e:hosts` | exit 0: 4 hosts PASS |
| — claude 2.1.358 | 32/32, 3 chamadas; install-proof PASS |
| — codex 0.172.0 | 32/32, 3 chamadas; install-proof PASS |
| — copilot 1.0.129 | 48/48, 2 chamadas; install-proof PASS (compactação só em host-stub) |
| — antigravity 1.6.4 | 32/32, 3 chamadas; install-proof PASS |
| Arquivos globais de hooks | SHA-256 iguais antes e depois (`digests.diff` vazio); nenhum hook do Aether no repositório |

### DEL-R5-18: **FECHADO**

Reprodução da CouncilCrew com `dist/cli/bin.js`, host claude falso (`.cmd` que responde 2.1.358), HOME/USERPROFILE falsos, em `validate-r3x/council/repro.mjs`. O efeito foi medido executando os argumentos gravados no arquivo do host.

| Passo | Resultado |
| :--- | :--- |
| `install --enforce` + providers, autorização `active` | injeta, sem `deny` |
| renomear; `install` puro | exit 6; manda rodar `uninstall` primeiro |
| `uninstall --json` | exit 0, `edited`, `enforce: true`, `reinstall_with: --workspace local --project orig-64fd1d1e --role builder --enforce` |
| `install` com essas flags | mesmo escopo, `enforce_active: true`, injeta, sem `deny` |
| controle: `install --enforce` sem flags de escopo | escopo `renamed-b79bc0b0`, `authorization_out_of_scope`, sem injeção, `deny` (o defeito original) |
| renomear sem `--enforce` | mesmo roteiro: injeta, sem `deny` |

`npx vitest run tests/integration/host-moved-project.test.ts`: 41/41. O critério do item 1 do ROADMAP pedia um teste que falha em `33d8397`: o BUILD_REPORT registra 38 de 41 vermelhos com o `src` de `f4e819c`; não refiz. CodeCrew (claude) e DeliveryCrew (4 hosts, com e sem `--enforce`) chegaram a FECHADO por reprodução própria.

### Achados novos

3 achados, todos LOW. As duas crews usaram `DEL-R5-21`: fica o da DeliveryCrew; o da CodeCrew passa a `DEL-R5-22`. Nenhum dos 7 LOW da rodada 3 foi agravado de forma material.

| ID | Severidade | arquivo:linha | Cenário | Conferência da CouncilCrew | Correção | Origem |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| CODE-R5-22 | LOW | `src/application/host-install.ts:727-731`; `redactMessage` em `src/contracts/exit-codes.ts` | Projeto movido **sem entrada reconhecida**, em pasta cujo nome casa com o padrão de chave `sk-` + 20 caracteres (`sk-learn-experiments`, `app-sk-translation-service-backend`): a mensagem sai `--project [REDACTED_KEY]`. O guia e o runbook mandam copiar as flags e apagar o manifesto | Reproduzido nos dois nomes; `install` com o valor mutilado sai 2 (`Invalid project_id`). `task-translation-…` sai íntegro | Se `redactMessage(flags) !== flags`, mandar ler `scope` e `enforce` no manifesto antes de apagar; testar passando por `formatProcessError` | CodeCrew |
| DEL-R5-21 | LOW | `src/application/host-install.ts:654-662`, `:702`; guia; RUNBOOK §6; `docs/reference/security.md:61` | Pasta de terceiro sem Git, com manifesto de outra máquina e providers do mesmo escopo: seguir o procedimento faz adotar o escopo alheio | Reproduzido: `uninstall` dá `manifest_only` com `--project their-scope --enforce`; o `install` com elas injeta o handoff alheio e aplica a revogação alheia, avisando só `enforce_trust_unverified` | Aviso no texto e no relatório: as flags vêm de um manifesto achado na pasta; usar só se a pasta e `.aether/providers/` são suas | DeliveryCrew |
| DEL-R5-22 | LOW | `RUNBOOK_R5_HARNESS_ADAPTERS.md:96` | Cópia independente de um projeto com `--enforce`, seguindo ao pé da letra o bloco do runbook: a cópia fica sem bloqueio e sem aviso `enforce_removed` (o manifesto já saiu) | Reproduzido: `uninstall` diz `enforce: true`; a cópia fica `enforce: false`, revogada sem `deny`; a origem segue negando. O guia (`agent-hosts.md`) diz "keep `--enforce`" | Acrescentar "mais `--enforce` se `reinstall_with` o trouxe" | CodeCrew (lá, DEL-R5-21) |

### Severidade

Só pelas definições da rubrica (MEDIUM: defeito real em cenário plausível, ou AT sem prova efetiva; LOW: melhoria, borda improvável, texto, estilo; CRITICAL inclui "execução indevida" e "bloqueado por engano em uso normal").

- **DEL-R5-21 é LOW.** Examinei MEDIUM. Exige, juntos: pasta recebida por fora do Git (o `.aether/.gitignore` exclui `hosts/`; manifesto rastreado é recusado) com o manifesto de outra máquina; o usuário instalar o Aether nela; esbarrar no exit 6 e seguir o roteiro de "projeto movido" numa pasta que ele não moveu; e executar um comando com o nome de projeto alheio à vista. O acréscimo real é só a **injeção**: controle sem o manifesto, com os mesmos providers e `install --enforce`, já dá `deny` em tudo (escopo divergente), sem injeção. O bloco injetado é marcado como não confiável, `security.md:52-53` já manda olhar o `.aether/` de um repositório alheio, e quem controla a pasta controla outros arquivos que o agente lê. É borda improvável. Ressalva: a frase de `security.md:61` sobre pasta sem Git não menciona as flags; e, numa cópia legítima de um colega, herdar o escopo é o efeito desejado.
- **CODE-R5-22 é LOW.** Examinei MEDIUM. Exige três condições: nome de pasta com `sk-` em início de palavra seguido de 20 ou mais caracteres, projeto movido, e nenhuma entrada do Aether reconhecida no arquivo do host. A falha é ruidosa (o `install` recusa o valor; não troca o escopo em silêncio) e o escopo continua nos providers. No caminho normal (relatório em stdout) o valor sai íntegro. É borda improvável.
- **DEL-R5-22 é LOW.** O precedente DEL-R5-08 (rodada 1, MEDIUM) era do mesmo tipo, mas no caminho rotineiro (atualização do host, §5) e sem nenhuma menção às flags. Aqui é a variante "cópia independente" de um projeto com bloqueio, só no RUNBOOK; o parágrafo anterior da mesma seção trata do `--enforce`, o relatório do `uninstall` mostra `enforce: true` e o guia do usuário está certo. É omissão de texto em borda.

### Notas por crew

| Crew | Peso | Nota | Itens | Origem |
|------|:---:|:---:|-------|--------|
| SpecCrew | 40% | 98 | objetivo 24/25; requisitos 35/35; ATs 25/25; bordas 14/15 | rodada 3 (`33d8397`); não voltou |
| CodeCrew | 35% | 93 | aderência 29/30; caminho crítico 24/25; tipagem/erros 22/25; testes 18/20 | conferência extra |
| DeliveryCrew | 25% | 98 | Segurança 98 (25+24+24+25); Operação 98 (29+24+25+20) | conferência extra, com um ajuste da CouncilCrew |

Spec vem da rodada 3 porque a mudança não altera requisito nem AT: `git diff 33d8397..HEAD` é vazio em `DEFINE_R5_HARNESS_ADAPTERS.md` e em `contracts/`; em `tests/` há só um arquivo **adicionado**; o DESIGN ganha um parágrafo que descreve campos novos do relatório de `uninstall`.

Descontos frente à rodada 3:

- Tipagem/erros 23 -> 22: CODE-R5-22 (-1).
- Segurança, payload não confiável 25 -> 24: DEL-R5-21 (-1).
- Operação, runbook 26 -> 30 com o DEL-R5-18 fechado (+4), depois 29 por DEL-R5-22 (-1). A DeliveryCrew não viu o DEL-R5-22 e dera 30/30 e 99; **é o único ajuste da CouncilCrew**.

### Notas por dimensão

| Dimensão | Peso | Nota | Gate (>= 90) |
|----------|:---:|:---:|:---:|
| Spec | 0,30 | 98 | sim |
| Code | 0,25 | 93 | sim |
| Arquitetura (29/30) | 0,20 | 96,67 | sim |
| Segurança | 0,15 | 98 | sim |
| Operação | 0,10 | 98 | sim |

### Conta (comando e saída)

```bash
node -e '
const s=24+35+25+14,c=29+24+22+18,seg=25+24+24+25,op=29+24+25+20,d=seg*0.6+op*0.4,a=29/30*100;
console.log(`Spec = 24+35+25+14 = ${s} (rodada 3, 33d8397)\nCode = 29+24+22+18 = ${c}\nSeguranca = 25+24+24+25 = ${seg}; Operacao = 29+24+25+20 = ${op}\nDelivery = ${seg}*0.60 + ${op}*0.40 = ${d.toFixed(2)}\nArquitetura = 29/30*100 = ${a.toFixed(2)}\nTres crews = ${s}*0.40 + ${c}*0.35 + ${d.toFixed(2)}*0.25 = ${(s*.4+c*.35+d*.25).toFixed(2)}\nCinco dimensoes = ${s}*0.30 + ${c}*0.25 + ${a.toFixed(2)}*0.20 + ${seg}*0.15 + ${op}*0.10 = ${(s*.3+c*.25+a*.2+seg*.15+op*.1).toFixed(2)}`)'
```

```text
Spec = 24+35+25+14 = 98 (rodada 3, 33d8397)
Code = 29+24+22+18 = 93
Seguranca = 25+24+24+25 = 98; Operacao = 29+24+25+20 = 98
Delivery = 98*0.60 + 98*0.40 = 98.00
Arquitetura = 29/30*100 = 96.67
Tres crews = 98*0.40 + 93*0.35 + 98.00*0.25 = 96.25
Cinco dimensoes = 98*0.30 + 93*0.25 + 96.67*0.20 + 98*0.15 + 98*0.10 = 96.48
```

### Achados abertos

10 itens: 0 CRITICAL, 0 HIGH, 0 MEDIUM, **10 LOW** (7 da rodada 3, detalhados na tabela dela, e 3 novos).

| ID | Severidade | Resumo |
| :--- | :--- | :--- |
| CODE-R5-14 (resíduo) | LOW | claim de lock órfão pode ser apagado por concorrente |
| CODE-R5-18 | LOW | falta de permissão em `.aether/hosts` aparece como "outra operação em andamento" |
| CODE-R5-19 (= SPEC-R5-12) | LOW | acima de 100 arquivos de provider, aviso e telemetria incompletos |
| CODE-R5-21 | LOW | três comportamentos sem teste |
| CODE-R5-22 | LOW | flags redigidas na mensagem de erro |
| DEL-R5-19 (inclui CODE-R5-20) | LOW | contornos da guarda do manifesto (`/proc` e variáveis `GIT_*`) |
| DEL-R5-20 (= SPEC-R5-13) | LOW | `.git` sem `git` no PATH: mensagem de "corrompido" |
| DEL-R5-21 | LOW | o roteiro adota o escopo de manifesto que veio com a pasta |
| DEL-R5-22 | LOW | RUNBOOK §6, cópia independente sem `--enforce` |
| SPEC-R5-11 | LOW | frase do DESIGN sobre `host_binary_changed` |

### O que não foi verificado

Nenhum host real nesta conferência. A CouncilCrew reproduziu à mão só o claude; codex, copilot e antigravity por teste (41/41) e pelo parecer da DeliveryCrew. Linux, macOS, SMB, mover entre volumes, `--scope user`, shim real do `npm link`, o `node -e` do RUNBOOK §8, mutantes (só a CodeCrew rodou), latência, suíte completa e gates (só logs), digests globais (só pelo log). A SpecCrew não reavaliou o SHA `d42f2db`; os 55 AT com prova vêm da rodada 3.

### Veredito

**PASS.** Zero CRITICAL, HIGH e MEDIUM; as cinco dimensões >= 90; todos os AT com prova (55, da rodada 3, sem AT alterado). Os 10 LOW vão para o backlog do SHIPPED. Este PASS foi obtido **fora do limite de 3 rodadas do plano**, numa conferência extra autorizada pelo usuário.

---

## Gate Criteria (conferência extra)

| Gate | Pass Condition | Result | Evidence |
|------|----------------|--------|----------|
| Specification alignment | Requisitos atendidos | PASSOU | 98 (rodada 3); diff sem requisito nem AT alterado |
| Architecture fidelity | Segue o DESIGN | PASSOU | 96,67 |
| Code quality | Lint, tipos, testes, manutenção | PASSOU | 93; só LOW |
| Security and DevOps | Sem defeito de segurança acima de LOW | PASSOU | 98 |
| Production readiness | Rollback e diagnóstico corretos | PASSOU | 98; DEL-R5-18 fechado |

## Gate Criteria (rodada 3)

| Gate | Pass Condition | Result | Evidence |
|------|----------------|--------|----------|
| Specification alignment | Requisitos atendidos | PASSOU | 55 REQ, 55 AT; 98 |
| Architecture fidelity | Segue o DESIGN | PASSOU | 96,67 |
| Code quality | Lint, tipos, testes, manutenção | PASSOU | 94; só LOW |
| Security and DevOps | Sem defeito de segurança acima de LOW | PASSOU | 99 |
| Production readiness | Rollback e diagnóstico corretos | RESSALVA | 95; DEL-R5-18 (MEDIUM) |

## Gate Criteria (rodada 2)

| Gate | Pass Condition | Result | Evidence |
|------|----------------|--------|----------|
| Specification alignment | Requisitos atendidos | RESSALVA | REQ-555 PARTIAL (LOW) |
| Architecture fidelity | Segue o DESIGN | PASSOU | 96,67 |
| Code quality | Lint, tipos, testes, manutenção | RESSALVA | 92; CODE-R5-13 (MEDIUM) |
| Security and DevOps | Sem defeito de segurança acima de LOW | PASSOU | 96 |
| Production readiness | Rollback e diagnóstico corretos | RESSALVA | 94; DEL-R5-13 (MEDIUM) |

## Gate Criteria (rodada 1)

| Gate | Pass Condition | Result | Evidence |
|------|----------------|--------|----------|
| Specification alignment | Requisitos do DEFINE rastreáveis e atendidos | FALHOU | 10 PARTIAL; AT-533 sem prova |
| Architecture fidelity | Segue o DESIGN | FALHOU | 80/100 |
| Code quality | Lint, tipos, testes, manutenção | FALHOU | 80/100, apesar de `verify` verde |
| Security and DevOps | Sem defeito de segurança aberto | FALHOU | DEL-R5-01, DEL-R5-02 |
| Production readiness | Rollback e diagnóstico definidos | FALHOU | 86/100 |

## Critical Issues

Nenhum aberto. O CRITICAL da rodada 1 (DEL-R5-01) está fechado.

## Evidence Register

| Evidence Type | Expected Source | Status | Notes |
|---------------|-----------------|--------|-------|
| Requirements | `DEFINE_R5_HARNESS_ADAPTERS.md` | Presente | 55 REQ, 55 AT |
| Architecture | `DESIGN_R5_HARNESS_ADAPTERS.md` | Presente | Linha 445 a corrigir (SPEC-R5-11) |
| Build output | `BUILD_REPORT_R5_HARNESS_ADAPTERS.md` | Presente | Seções "Correções da rodada 2" e "Correção pós-rodada 3" |
| Code tree | `git diff master...HEAD` | 226 arquivos, +23079/-363 | Nada faltando (medido na rodada 3) |
| Pareceres | SpecCrew, CodeCrew, DeliveryCrew | Presentes | Pastas temporárias `validate-r1` a `validate-r3x` da sessão; reprodução da conferência extra em `validate-r3x/council` |

## Follow-up Actions

| Priority | Action | Exit Criteria |
|----------|--------|---------------|
| — | Fase 4 (ship) | Conforme o GOAL, com `e2e:hosts` e gates no commit final |
| P3 | 10 LOW | Backlog do SHIPPED, ou correção |

## Audit Notes

Estado atual: SHA `d42f2db` (conferência extra); as rodadas 1 (`01a24c5`), 2 (`7e7b6d7`) e 3 (`33d8397`) ficam como histórico. Na conferência extra a CouncilCrew não alterou código, não fez commit, não rodou `verify`, `verify:pack` nem `e2e:hosts` e não chamou host real; do repositório só escreveu este relatório e o ROADMAP.
