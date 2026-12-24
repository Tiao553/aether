# VALIDATION REPORT: R5-HARNESS-ADAPTERS

> Evidence-based quality gate verdict for SDD Phase 3.5.

## Document Control

| Attribute | Value |
|-----------|-------|
| Feature | R5-HARNESS-ADAPTERS |
| Generated At | 2026-12-24 |
| Rodada atual | 2 de no máximo 3 (SHA `7e7b6d7`) |
| Validation Score | **95,23/100** (cinco dimensões); 94,80/100 (três crews) |
| Verdict | **CONDITIONAL** |
| Recommended Artifact | `ROADMAP_R5_HARNESS_ADAPTERS.md` |
| Gate Owner | CouncilCrew |
| Source Artifacts | `DEFINE_R5_HARNESS_ADAPTERS.md`, `DESIGN_R5_HARNESS_ADAPTERS.md`, `BUILD_REPORT_R5_HARNESS_ADAPTERS.md` |

## Executive Summary

A rodada 2 está **CONDITIONAL**: zero CRITICAL e zero HIGH, as cinco dimensões estão acima de 90, mas há **2 MEDIUM** abertos (CODE-R5-13 e DEL-R5-13) e 12 LOW. Os 26 achados consolidados da rodada 1 estão FECHADOS. `verify`, `verify:pack` e `e2e:hosts` (execução única dos 4 hosts) saíram com exit 0 no SHA avaliado. PASS exige zero MEDIUM.

| Decision Item | Result |
|---------------|--------|
| Production readiness | Condicional: corrigir os 2 MEDIUM |
| Runbook eligibility | Sim, com as ressalvas DEL-R5-16 |
| Roadmap eligibility | Sim |
| Blocking issues | 0 CRITICAL, 0 HIGH; 2 MEDIUM impedem o PASS |

A seção "Rodada 1" abaixo é histórico: notas, veredito e cobertura são do SHA `01a24c5`. Só a coluna "Situação" da tabela de achados foi atualizada na rodada 2.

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

_Não executada._ Mesma estrutura. É a última rodada permitida (GOAL, seção 5).

---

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
| Architecture | `DESIGN_R5_HARNESS_ADAPTERS.md` | Presente | Linhas 478 e 538 a corrigir |
| Build output | `BUILD_REPORT_R5_HARNESS_ADAPTERS.md` | Presente | Gates em `7e7b6d7` |
| Code tree | `git diff master...HEAD` | 221 arquivos, +21942/-283 | Nada faltando |
| Pareceres | SpecCrew, CodeCrew, DeliveryCrew | Presentes | Pastas temporárias `validate-r1` e `validate-r2` da sessão; reproduções da CouncilCrew em `validate-r2/council` |

## Follow-up Actions

| Priority | Action | Exit Criteria |
|----------|--------|---------------|
| P2 | CODE-R5-13, DEL-R5-13 | Zero MEDIUM; rodada 3 |
| P3 | 12 LOW | Corrigir ou levar ao backlog do SHIPPED |

## Audit Notes

Estado atual: retrato do SHA `7e7b6d7` (rodada 2); a rodada 1 (`01a24c5`) fica como histórico. A CouncilCrew não alterou código, não fez commit, não rodou os gates, não chamou host real e só escreveu este relatório, o ROADMAP e arquivos temporários.
