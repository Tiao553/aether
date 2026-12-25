# GOAL: R5-HARNESS-ADAPTERS, do `/define` ao `/ship`

> Plano de execução e prompt de `/goal` para o Round 5. O orquestrador lê este arquivo inteiro antes de agir e volta a ele depois de cada compactação.

| Atributo | Valor |
| :--- | :--- |
| **Feature** | `R5-HARNESS-ADAPTERS` |
| **Base** | `v0.5.0-r3`, commit `2e159c1`, branch `master` |
| **Alvo** | `v0.6.0-r5`, tags `r5-harness-adapters` e `v0.6.0-r5` |
| **Orquestrador** | Opus 5.6 (`claude-opus-5-6`) |
| **Agentes de execução e validação** | Sonnet 5.6 (`model: "sonnet"` em toda chamada da ferramenta Agent), para economizar |
| **Data do plano** | `2026-12-24` |
| **Status** | `✅ Shipped` |

---

## 1. Objetivo

Ligar o Aether a quatro hosts reais, **Claude Code, Codex, GitHub Copilot CLI e Antigravity**, por hooks instaláveis e reversíveis. Ao final, o usuário instala o Aether em um projeto com um comando, abre o host e vê o Aether atuando.

O round termina no `/ship` do AgentSpec (Fase 4): artefatos arquivados, commit e tags locais. `git push`, publicação em npm e instalação na configuração global do usuário ficam fora.

> **Colisão de nome:** no Claude Code, `/ship` é outra skill, que faz push e abre PR. Neste plano, "ship" é sempre a Fase 4 do AgentSpec, executada por um subagente. Nunca invoque a skill `/ship` nem a `ship-local`.

---

## 2. Fatos verificados em 2026-12-24

| Fato | Evidência | Consequência |
| :--- | :--- | :--- |
| Os 4 hosts estão instalados: Claude Code `2.1.358`, Codex `0.172.0`, Copilot CLI `1.0.129`, Antigravity `agy 1.5.32` | `--version` de cada um | O teste nativo é possível nesta máquina |
| Os 4 têm modo headless: `claude -p`, `codex exec`, `copilot -p`, `agy -p` | `--help` de cada um | O E2E pode ser automatizado. Login e cota ainda não foram testados |
| O Claude Code troca a saída de ferramentas com `hookSpecificOutput.updatedToolOutput` | Documentação oficial de hooks | [CAPABILITY_MATRIX_HOSTS.md](../../../../design/CAPABILITY_MATRIX_HOSTS.md) está defasada: registra só `OBS + INJ` em `post.tool` |
| O Copilot também carrega hooks do `.claude/settings.json` do repositório | `copilot help hooks` | Instalar nos dois hosts pode disparar o mesmo evento duas vezes |
| No Claude Code, exit `2` de um hook bloqueia a ação. No Copilot, `preToolUse` que falha nega a chamada | Documentação e `copilot help hooks` | O exit `2` do Aether (`INVALID_SCHEMA_OR_ARGS`) bloquearia o usuário por engano |
| O Codex exige confiança registrada para rodar hooks | `codex exec --help` (`--dangerously-bypass-hook-trust`) | Instalar não basta; `status` precisa mostrar que falta a confiança |
| O changelog do Antigravity cita `SessionStart` e `UserPromptSubmit` em plugins | `agy changelog` | A linha `N/D` de `session.start` precisa ser testada de novo |
| `npm run verify` falhou 1 de 150 testes com outras tarefas em paralelo (`describe` em 604 ms, limite de 500 ms). Isolado, passou 7/7 e levou de 111 a 127 ms | Execução direta | O gate só roda sem agentes nem outros comandos em paralelo |
| Já existem hooks do usuário em `~/.claude/settings.json` e em plugins do Antigravity | Leitura dos arquivos | Preservar configuração alheia é requisito testável |
| O Context7 MCP não está configurado no Claude Code | `claude mcp list` | Usar documentação oficial e ajuda local do host; registrar a troca no `ADR-006` |

---

## 3. Decisões fechadas

Não reabra estas decisões durante o goal. Se uma prova as contradisser, registre a evidência no `ADR-006` e siga a alternativa indicada.

1. **Os 4 hosts entram no R5.** O usuário pediu todos. O piloto único do `ROUND_CONTROL.md` vira um gate interno: os outros três só começam quando o piloto passar no teste nativo. OpenCode segue adiado.
2. **Piloto: Claude Code.** Ele troca a saída de ferramentas, tem isolamento por `--setting-sources` e expõe hooks em `--include-hook-events`. Alternativa, se o teste nativo falhar: Codex.
3. **Os 14 schemas atuais ficam congelados.** O R5 reutiliza `aether.HookEnvelope/v1` e acrescenta só `aether.HostIntegrationManifest/v1`, chegando a 15. Eventos sem equivalente no enum, como `Stop` e `SessionEnd`, ficam fora.
4. **Um handler, quatro tradutores.** `aether hook run --host <id>` lê o JSON nativo em `stdin`, normaliza para `HookEnvelope/v1`, chama os casos de uso existentes e traduz a resposta para o formato do host. Regra de negócio não entra no adapter.
5. **Falha do Aether nunca trava o host.** `hook run` sai com `0`, sem decisão, e manda o diagnóstico para `stderr` e telemetria. A tabela de exit codes continua valendo para os outros comandos. O bloqueio é uma resposta explícita no formato do host.
6. **`pre.tool` observa por padrão.** Só nega com `--enforce` na instalação e `TaskAuthorization/v3` revogada, expirada ou fora de escopo.
7. **Escopo de projeto por padrão.** `--scope user` existe, mas o goal só o testa contra um diretório home falso.
8. **Capacidade não provada é rebaixada.** O que não passar no teste nativo da versão instalada vira `OBS` ou `N/D`. `cache_read` e `cache_write` ficam `"UNKNOWN"` sem dado oficial do provider.
9. **Sem daemon, sem LLM no Aether e sem dependência nova em produção.**

### Comportamento por evento

| Evento lógico | O que o Aether faz | Quando o host não suporta |
| :--- | :--- | :--- |
| `session.start` | Injeta a projeção `L0`/`L1`; após compactação, restaura o último checkpoint | Injeta no primeiro `pre.prompt` |
| `pre.prompt` | Admite contexto e injeta só o que mudou desde a última revisão | Registra `N/D` |
| `pre.tool` | Observa; nega apenas nas condições da decisão 6 | Observa |
| `post.tool` | Guarda saída extensa no Blob Store e a troca pela versão filtrada com `artifact_uri` | Guarda e injeta um ponteiro de até 200 tokens; não declara economia |
| `compaction` | Grava checkpoint determinístico | Registra `N/D` |
| `pre.model` | Só observa, se o host expuser o evento | Registra `N/D` |

Sem providers configurados no projeto, o hook não injeta nada e sai com `0`.

### Comandos novos

```text
aether host detect --json
aether host plan      --host <claude|codex|copilot|antigravity> [--scope project|user] --json
aether host install   --host <id> [--scope project|user] [--enforce] --json
aether host status    [--host <id>] --json
aether host uninstall --host <id> [--scope project|user] --json
aether hook run       --host <id>
```

- `plan` mostra o diff e não escreve nada.
- `install` guarda no manifesto o digest anterior e as entradas criadas. Repetir o comando não altera nenhum byte.
- `uninstall` remove só as entradas do Aether. Se nada mais mudou, o arquivo volta byte a byte. Se o usuário editou o arquivo depois, as edições dele ficam.
- Arquivo de configuração inválido gera erro antes de qualquer escrita.
- No Claude Code, o alvo padrão é `.claude/settings.local.json`, em forma `command` + `args`, sem shell. O `DESIGN` confirma o caminho dos outros hosts com captura real.

---

## 4. Como orquestrar

### Papéis

O orquestrador não escreve código de produção. Ele despacha agentes, integra arquivos compartilhados, roda os gates, faz commits e decide avanço. Cada fase vai para um subagente `general-purpose` com `model: "sonnet"`. O prompt do subagente manda ler primeiro a persona do AgentSpec e a skill da fase.

Raiz das personas (`$AS`): `C:/Users/sebas/.gemini/config/plugins/agentspec-de`

| Fase | Persona | Skill | Saída |
| :--- | :--- | :--- | :--- |
| 1. Define | `$AS/rules/specialists/workflow/define-agent.md` | `$AS/skills/define/SKILL.md` | `DEFINE_R5_HARNESS_ADAPTERS.md` |
| 2. Design | `$AS/rules/specialists/workflow/design-agent.md` | `$AS/skills/design/SKILL.md` | `DESIGN_R5_HARNESS_ADAPTERS.md`, `ADR-006`, matriz atualizada |
| 3. Build | `$AS/rules/specialists/workflow/build-agent.md` | `$AS/skills/build/SKILL.md` | Código, testes, `BUILD_REPORT_R5_HARNESS_ADAPTERS.md` |
| 3.5 Validate | Definida na Fase 3.5 deste plano | Definida na Fase 3.5 deste plano | `VALIDATION_REPORT_R5_HARNESS_ADAPTERS.md`; `ROADMAP_...` se não passar |
| 4. Ship | `$AS/rules/specialists/workflow/ship-agent.md` | `$AS/skills/ship/SKILL.md` | Pasta em `archive/`, `SHIPPED_<data>.md` |

### Onde este plano substitui o AgentSpec

- **Aprovação entre fases e chunks:** a skill `/build` manda parar e perguntar. Aqui o avanço é automático quando o gate passa.
- **Pasta isolada `{FEATURE}/`:** não criar. O código vai para `src/`, `tests/` e `contracts/`.
- **Ferramentas Python (`ruff`, `mypy`, `pytest`):** usar `npm run verify` e `npm run verify:pack`.
- **`GEMINI.md`:** não existe neste repositório. Usar `design/ROUND_CONTROL.md`.
- **`/validate`:** usar a versão trazida para a Fase 3.5 deste plano. O script original (`skills/validate/scripts/main.py`) não roda aqui: exige chave de API externa, e `--mock` gera nota fictícia.

### Regras de paralelismo

- Só rodam em paralelo agentes que escrevem em arquivos diferentes.
- `package.json`, `manifest.yaml`, `src/cli/index.ts`, `help.ts`, `registry.ts` e testes de contagem pertencem ao orquestrador ou ao agente do chunk 1 e do chunk 5.
- `npm run verify` e `verify:pack` rodam sozinhos, um depois do outro. Falha de tempo só conta como regressão se repetir com a máquina livre. O limite de 500 ms não sobe.

### Estado e retomada

O estado oficial fica em `BUILD_REPORT_R5_HARNESS_ADAPTERS.md` e na matriz do `ROUND_CONTROL.md`, atualizados a cada chunk e fase. Após compactação ou retomada: ler este arquivo, o `BUILD_REPORT`, `git log -10` e `git status`, e continuar da primeira etapa sem prova.

---

## 5. Sequência

Trabalhar na branch `r5-harness-adapters`, criada a partir de `master`. Um commit convencional por fase ou chunk aprovado.

### Fase 1: Define

Requisitos, casos negativos e testes de aceite `AT-501` em diante, cobrindo a seção 6. Incluir os 6 itens `LOW` herdados do R3: `SPEC-02`, `CODE-R3-02`, `CODE-R3-04`, `DEL-R3-02`, `DEL-R3-03`, `DEL-R3-05`. Os três `DEL-*` estão descritos de forma genérica no `SHIPPED` do R3; se o detalhe não estiver nos arquivos arquivados nem no histórico Git, registrar como irrecuperável, sem inventar conteúdo.

**Gate:** Clarity Score `>= 14/15`; todo requisito tem um `AT`.

### Fase 2: Design

1. **Captura nativa, antes do desenho.** Um agente por host cria um projeto Git temporário fora do repositório, instala um hook que só grava `stdin` e roda um prompt headless curto. Os payloads, sem segredos nem dados pessoais, viram fixtures em `tests/fixtures/hosts/<host>/<versão>/`.
2. Conferir cada evento com a documentação oficial da versão instalada.
3. Escrever o `ADR-006`, atualizar a matriz com versão exata e tipo de prova, e gerar o `DESIGN` com manifesto de arquivos por chunk.

**Gate:** cada célula `INJ` ou `TRF` tem captura nativa ou está rebaixada; nenhuma linha do manifesto pertence a dois agentes paralelos.

### Fase 3: Build

| Chunk | Conteúdo | Execução |
| :--- | :--- | :--- |
| 0. Higiene | Itens herdados do R3; teste de tempo de `cli.test.ts` com até 3 tentativas, como o `run-gate.mjs` já faz | 1 agente |
| 1. Núcleo | Port `src/ports/host-bridge.ts`, normalização, casos de uso de instalação e de hook, `HostIntegrationManifest/v1`, comandos `host` e `hook`, contagens de 14 para 15 | 1 agente |
| 2. Piloto | `src/adapters/hosts/claude/`, testes com fixtures e E2E nativo | 1 agente, depois 1 revisor independente |
| 3. Expansão | `src/adapters/hosts/codex/`, `copilot/` e `antigravity/`, cada um com testes e E2E nativo | 3 agentes em paralelo |
| 4. Convivência | Dois hosts no mesmo repositório, evento duplicado, escritor único, hooks de terceiros preservados | 1 agente |
| 5. Entrega | `scripts/e2e-hosts.mjs`, `npm run e2e:hosts`, `verify:pack`, CI, README, `docs/guides/agent-hosts.md`, roadmap e runbook | 1 agente |

**Gate de cada chunk:** `npm run verify` com exit `0`. **Gate do piloto:** E2E nativo do Claude Code aprovado antes do chunk 3.

### Fase 3.5: Validate

Método `/validate` do AgentSpec (`sdd-for-google`, commit `9112f3a`), com as mesmas crews, pesos e arbitragem. Os critérios de SQL, Spark e dbt foram trocados por equivalentes para uma CLI TypeScript. A nota mínima de 90 e a divisão 60/40 da DeliveryCrew seguem a prática local do R3; o original usa 85 e não pontua segurança à parte.

**1. Contexto único.** O orquestrador roda `verify`, `verify:pack` e `e2e:hosts`, guarda as saídas e monta um pacote com SHA do commit, `DEFINE`, `DESIGN`, `BUILD_REPORT`, `RUNBOOK`, saídas dos gates e `git diff --stat master...HEAD`. Todas as crews recebem o mesmo pacote, e ninguém altera código até o veredito.

**2. Três crews em paralelo.** Um subagente Sonnet por crew, que não escreveu o código, só lê e não vê o parecer das outras. Depois, `git status` confirma que nada mudou.

| Crew | Peso | O que avalia, em pontos de 100 |
| :--- | :---: | :--- |
| **SpecCrew** | 40% | Objetivo e fluxos do usuário (25); cada requisito do `DEFINE` com arquivo e linha (35); cada `AT`, positivo e negativo, com teste ou saída (25); casos de borda: payload vazio, evento duplicado, versão desconhecida do host, timeout (15) |
| **CodeCrew** | 35% | Aderência ao `DESIGN` e à arquitetura hexagonal (30); caminho crítico: latência do hook, CAS e transações SQLite, escrita atômica, idempotência (25); tipagem estrita, erros e duplicação (25); qualidade dos testes, com fixtures capturadas dos hosts (20) |
| **DeliveryCrew** | 25% | **Segurança, 60% da nota:** segredos (25); caminhos e escrita em configuração alheia (25); payload não confiável e execução de comandos (25); permissões e confiança do host (25). **Operação, 40%:** runbook (30); diagnóstico e telemetria (25); repetição segura de `install` e `hook run` (25); rollback por `uninstall` (20) |

A DeliveryCrew também compara o manifesto do `DESIGN` com o que existe: arquivos faltando, arquivos inesperados e requisitos `DELIVERED`, `PARTIAL` ou `MISSING`.

Cada achado traz ID, severidade (`CRITICAL`, `HIGH`, `MEDIUM`, `LOW`), arquivo e linha, cenário de falha e correção. Ponto descontado sem achado correspondente é inválido.

**3. CouncilCrew.** Um quarto subagente Sonnet confere cada achado no código, remove duplicatas, resolve conflitos e escreve o relatório a partir de `VALIDATION_REPORT_TEMPLATE.md`. Regras de precedência:

1. Segurança e perda de dados valem mais que qualquer nota.
2. Requisito não atendido vale mais que código limpo.
3. Achado descartado precisa de justificativa com evidência.

**4. Notas.** O orquestrador recalcula as duas fórmulas com um comando e confere, no código, os achados `MEDIUM` ou maiores, inclusive os descartados.

```text
Três crews      = Spec * 0.40 + Code * 0.35 + Delivery * 0.25
Cinco dimensões = Spec * 0.30 + Code * 0.25 + Arquitetura * 0.20 + Segurança * 0.15 + Operação * 0.10
Arquitetura     = pontos de aderência da CodeCrew / 30 * 100
```

**5. Veredito.**

| Veredito | Condição | Próximo passo |
| :--- | :--- | :--- |
| `PASS` | As 5 dimensões `>= 90`, zero `CRITICAL`, `HIGH` ou `MEDIUM`, todos os `AT` com prova | Fase 4 |
| `CONDITIONAL` | Sem `CRITICAL` nem `HIGH`, mas com `MEDIUM` ou dimensão entre 70 e 89 | Gerar `ROADMAP`, corrigir e revalidar |
| `BLOCKED` | Algum `CRITICAL` ou `HIGH`, `AT` sem prova ou dimensão abaixo de 70 | Voltar ao build |

Na revalidação, os gates rodam de novo e voltam as crews com achados abertos ou com arquivos da sua área alterados. O máximo é de 3 rodadas. Achados `LOW` restantes vão para o backlog do `SHIPPED`.

### Fase 4: Ship

1. Subir a versão para `0.6.0` em todos os pontos que a declaram e atualizar o `CHANGELOG.md`.
2. Arquivar os artefatos em `.agents/sdd/archive/R5-HARNESS-ADAPTERS/`, incluindo este arquivo, com `SHIPPED_<data>.md`.
3. Atualizar `ROUND_CONTROL.md`: matriz, `ADR-006` e changelog.
4. Rodar de novo `verify`, `verify:pack`, `changelog:check` e a varredura de segredos.
5. Commit, `git merge --ff-only` em `master` e as duas tags anotadas. Sem push.

---

## 6. Provas obrigatórias

| Tema | Prova |
| :--- | :--- |
| Instalação | Instalar duas vezes não muda bytes; instalar e desinstalar restaura o original; hooks e chaves de terceiros ficam intactos; JSON inválido, symlink e caminho UNC falham antes de escrever |
| Falha segura | Payload inválido, banco travado, provider ausente e timeout deixam o host seguir: exit `0`, sem decisão de bloqueio |
| Bloqueio | Com `--enforce` e autorização revogada, a ferramenta não executa no host real. Sem `--enforce`, executa |
| Saída extensa | Saída de `25k+` tokens é guardada e restaurada com SHA-256 idêntico; onde há `TRF`, o modelo recebe a versão reduzida |
| Continuidade | Compactação grava checkpoint e a sessão seguinte o restaura, onde o host permite |
| Convivência | Claude Code e Copilot no mesmo repositório processam cada evento uma vez |
| Isolamento | Sem vazamento entre projetos; segredos sintéticos são removidos de telemetria e fixtures |
| Desempenho | `hook run` abaixo de 500 ms a frio, com a máquina livre |
| Host real | `npm run e2e:hosts` registra host, versão, evento, efeito observado e resultado |

O E2E nativo usa a conta e a cota do usuário. Por isso é opcional, fica fora do `verify` e do CI, usa prompts curtos e faz no máximo 10 chamadas por host em cada execução completa.

**Host sem teste nativo:** se login, cota ou política externa impedir o teste após 2 tentativas, o adapter é entregue como `experimental`, com a causa exata em `host status`, na matriz e no `SHIPPED`. Isso não vale para o piloto nem para defeito do Aether.

---

## 7. Limites de segurança

- Nunca alterar `~/.claude`, `~/.codex`, `~/.copilot`, `~/.gemini` nem ler arquivos de credenciais. Comparar o digest dos arquivos de hooks antes e depois do E2E.
- Nunca instalar hooks do Aether neste repositório durante o goal: eles atuariam sobre a própria sessão que o constrói.
- Opções que ignoram permissões ou confiança só dentro do projeto temporário, com prompt fixo e hook do próprio Aether.
- Sem `git push`, PR, `npm publish`, `--no-verify`, `reset --hard` ou `stash`.
- Não afrouxar teste, limite ou schema para passar no gate.

---

## 8. Quando parar sem concluir

Parar e relatar `BLOCKED`, com evidência e a menor ação humana necessária, se:

- o piloto e a alternativa falharem no teste nativo;
- a validação não passar em 3 rodadas;
- o mesmo gate falhar 5 vezes pela mesma causa;
- for preciso quebrar um schema congelado ou um limite da seção 7.

---

## 9. Prompt do goal

Abra o Claude Code no terminal, na raiz do repositório:

```powershell
claude --model claude-opus-5-6 --permission-mode auto
```

Cole:

```text
/goal Entregue o round R5-HARNESS-ADAPTERS do Aether de ponta a ponta, do define ao ship do AgentSpec, seguindo .agents/sdd/archive/R5-HARNESS-ADAPTERS/GOAL_R5_HARNESS_ADAPTERS.md. Leia esse arquivo inteiro antes de agir e de novo após cada compactação. As decisões da seção 3 estão fechadas e os limites da seção 7 valem sempre.

COMO TRABALHAR
Você é o orquestrador. Use a ferramenta Agent para executar cada fase com subagentes general-purpose e model "sonnet" em toda chamada, inclusive nas crews de validação. Autorizo os subagentes previstos no plano, inclusive em paralelo. Cada um lê primeiro a persona e a skill indicadas na seção 4 e recebe escopo, arquivos que pode alterar, critérios de aceite e formato de retorno. Confira o resultado no disco; relato de subagente não é prova. Avance entre fases e chunks sem pedir aprovação quando o gate passar.

Ordem: define, design com captura nativa dos 4 hosts, build do piloto Claude Code, build em paralelo de Codex, Copilot e Antigravity, validate pelo método da Fase 3.5 (SpecCrew, CodeCrew e DeliveryCrew em paralelo, depois CouncilCrew), ship. Rode npm run verify sempre sozinho, sem agentes em paralelo.

Autorizo commits na branch r5-harness-adapters, merge ff-only na master local e as tags r5-harness-adapters e v0.6.0-r5. Autorizo até 10 chamadas headless por host em cada E2E completo, só em projetos temporários. Não autorizo push, PR, publicação, a skill /ship do Claude Code nem mudanças na configuração global dos hosts.

CONCLUÍDO QUANDO, em um único turno final, você tiver executado e mostrado na conversa a saída real de:
1. npm run verify com exit 0 e npm run verify:pack com exit 0, no commit final.
2. npm run e2e:hosts com uma linha por host: versão, eventos testados, efeito observado e resultado. Claude Code tem de estar PASS. Codex, Copilot e Antigravity têm de estar PASS ou experimental por causa externa comprovada em 2 tentativas.
3. A prova de que install repetido não muda bytes, de que uninstall restaura o arquivo original e de que hooks de terceiros foram preservados, nos 4 hosts.
4. O VALIDATION_REPORT da Fase 3.5: nota de cada crew e das 5 dimensões, recalculadas por comando, com veredito PASS, no mínimo 90 em cada dimensão e zero achado critical, high ou medium.
5. A listagem de .agents/sdd/archive/R5-HARNESS-ADAPTERS/ com DEFINE, DESIGN, BUILD_REPORT, VALIDATION_REPORT, RUNBOOK e SHIPPED; ADR-006 como ACCEPTED e R5 como SHIPPED no ROUND_CONTROL.md.
6. git status limpo, git log -1 na master e as duas tags apontando para o commit final.
7. Digests iguais, antes e depois, dos arquivos de hooks globais do usuário.
Termine com os comandos para eu instalar e testar cada host em um projeto meu, e com o que ficou experimental ou rebaixado.

Não vale como conclusão: resumo sem saída de comando, nota de validação em modo mock, teste pulado, limite afrouxado ou host simulado apresentado como nativo.

PARE SEM CONCLUIR se ocorrer uma condição da seção 8 ou após 80 turnos. Nesse caso, mostre a evidência, o estado no BUILD_REPORT e a menor ação que preciso tomar.
```

Para acompanhar, use `/goal` sem argumentos. Para cancelar, `/goal clear`. Se a sessão cair, `claude --resume` traz o goal de volta, mas zera a contagem de turnos.

---

## 10. Depois do ship

Teste em um projeto descartável antes de usar em um projeto real:

```powershell
aether host detect --json
aether host plan --host claude --json
aether host install --host claude --json
claude
aether host status --host claude --json
aether host uninstall --host claude --json
```

O comando `aether` precisa estar no `PATH`; o runbook do R5 deve trazer o passo de instalação local.
