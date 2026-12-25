# RUNBOOK: R5 Harness Adapters

> Operação dos hooks do Aether em Claude Code, Codex, Copilot CLI e Antigravity. Instalação e uso: [`docs/guides/agent-hosts.md`](../../../../docs/guides/agent-hosts.md). Os comandos rodam na raiz do **projeto do usuário**, nunca neste repositório.

## 1. Fatos que orientam o diagnóstico

- `aether hook run` sai sempre com `0`. Falha do Aether nunca bloqueia; o bloqueio é uma resposta explícita e só existe com `--enforce`, autorização inválida e versão de host provada.
- Telemetria: `.aether/telemetry/hooks.ndjson` (roda para `.1` acima de 5 MiB). Em falha, o hook também escreve uma linha JSON `{"aether_hook": ...}` em `stderr`.
- Manifesto: `.aether/hosts/<host>.json` (conteúdo anterior do arquivo do host e entradas criadas).
- Dados: `.aether/aether.db`, `.aether/blobs/` (saídas originais, sem redação) e `.aether/providers/` (do usuário).
- Versões provadas: Claude Code `2.1.358`, Codex `0.172.0`, Copilot CLI `1.0.129`, `agy` `1.6.4`, só em Windows 11 e modo headless.

## 2. Primeiros passos

```bash
aether doctor --strict-compile
aether host detect --json
aether host status --json
```

Em `status`, olhar `installed`, `consistency`, `verified`, `trust`, `enforce_active` e `warnings`. Depois as últimas linhas da telemetria:

```bash
tail -n 20 .aether/telemetry/hooks.ndjson
```

No PowerShell: `Get-Content .aether/telemetry/hooks.ndjson -Tail 20`.

## 3. Diagnóstico por sintoma

| Sintoma | Causa provável | Ação |
| :--- | :--- | :--- |
| Nenhuma linha na telemetria | O host não executou o hook: confiança pendente, sessão aberta fora da pasta do projeto, `disableAllHooks` | Ver `trust` em `status`; no Codex aprovar em `/hooks`; abrir o host na raiz |
| `not_installed` | `--root` aponta para outro diretório, ou o manifesto sumiu | `aether host install --host <id>` |
| `install` diz para usar `--scope user` | `--root` é o home, ou `CODEX_HOME`/`CLAUDE_CONFIG_DIR`/`COPILOT_HOME` aponta para dentro do projeto | `--scope user`, ou rodar na pasta do projeto |
| `manifest_corrupt: root mismatch` | Projeto movido, renomeado ou copiado | §6 |
| `manifest_corrupt: tracked by Git` | O manifesto veio versionado (de um clone) | Não confiar nele: `git rm --cached .aether/hosts/<host>.json`, conferir o arquivo do host, apagar o manifesto e reinstalar |
| `consistency: UNKNOWN` | O host não pôde ser verificado | Ler o aviso `status_failed` |
| `no_root` | Instalação de usuário em projeto sem `.aether/` | Criar `.aether/` (ou instalar no projeto) |
| Nada é injetado (`nothing_new`, `nothing_pending`) | Sem providers, escopo diferente do impresso no `install`, ou nada mudou | Conferir escopo com `status`; validar o arquivo com `aether contracts validate .aether/providers/handoff.json --schema themis.TaskHandoff/v3`; subir `revision` |
| `provider_unavailable` | A pasta `providers/` é um link ou tem mais de 100 JSON (um arquivo quebrado sozinho não causa isto) | Reduzir ou trocar a pasta; o evento seguinte volta a admitir |
| `provider_skipped` (`unreadable_file: <nome>`) | O arquivo citado está quebrado, ilegível ou inválido no schema | Validar com o schema do tipo, por exemplo `aether contracts validate .aether/providers/authorization.json --schema themis.TaskAuthorization/v3`, e corrigir |
| `authorization_unreadable` | Nenhuma autorização legível e válida sobrou: nada é bloqueado | Validar com `aether contracts validate .aether/providers/authorization.json --schema themis.TaskAuthorization/v3` |
| `payload_too_complex` | O host mandou mais de 200.000 valores JSON num evento | Esperado; o hook respondeu sem decisão |
| `payload_too_large` | O stdin passou de 10 MiB | Esperado; o hook respondeu sem decisão |
| `invalid_json` | O stdin do host não é um objeto JSON | Ver `native_event` e a versão do host; se repetir, rodar o §9 |
| `enforce_pending_trust` em `status` ou `install` | O host ainda não aprovou os hooks: nada é negado | No Codex, aprovar em `/hooks` |
| `enforce_trust_unverified` | A confiança não pôde ser conferida pelo Aether | Conferir à mão no host |
| `manifest_corrupt: not verifiable with Git` | Há `.git`, mas o `git` não está no `PATH` ou recusa o repositório | Corrigir o Git (`git status` na pasta) e repetir |
| `blocked_required_context` | O item L0 não cabe no orçamento | Encurtar o handoff |
| `duplicate` / `already_handled` | O mesmo evento chegou duas vezes | Esperado |
| `session_busy` | Outro hook da mesma sessão em andamento | Esperado sob paralelismo; repete no próximo evento |
| `deadline` | O hook passou de 1,5 s (disco lento, antivírus, saída enorme) | Ver `latency_ms`; medir a máquina; nada foi bloqueado |
| `skipped_too_large` | Saída acima de 10 MiB | Esperado |
| Ferramenta negada sem motivo aparente | `--enforce` com autorização revogada, expirada ou de outro escopo | Ver `authorization_id` na telemetria; corrigir o arquivo ou reinstalar sem `--enforce` |
| `--enforce` não nega | Versão não provada, host atualizado ou autorização ausente/ilegível | Ver `enforce_active` e `warnings` |
| Copilot nega todas as ferramentas | `node` movido ou removido (`preToolUse` falha fechado no Copilot) | Reinstalar, desinstalar ou apagar `.github/hooks/aether.json` |

## 4. Banco travado

O hook espera 250 ms por lock e, ao abrir o banco, repete a tentativa até 1 s depois de iniciar. Se não conseguir, responde neutro (exit `0`) e registra o erro (`database is locked` ou `commit_failed`) em `stderr` e na telemetria, que não depende do SQLite.

1. Fechar o processo que segura o banco (outra sessão, cliente SQLite, `aether` em execução longa).
2. O próximo evento funciona sem intervenção. Não apagar `aether.db-wal` nem `aether.db-shm` com processos abertos.
3. `aether host install`/`uninstall` com exit `6` e a mensagem "Another host operation holds": esperar 10 s e repetir; o lock `.aether/hosts/.lock` é considerado morto depois disso. Depois de uma queda, a primeira tentativa pode apenas limpar o `.takeover`: repetir. Se a mensagem persistir, conferir as permissões de `.aether/hosts/`.

## 5. Atualização do host

Versão nova = não verificada: o hook continua injetando e somando ponteiros, mas não nega nem troca saída.

1. `aether host status --host <id> --json` (avisos `host_version_changed`, `host_binary_changed`).
2. `aether host install --host <id>` atualiza o manifesto. **Repetir as mesmas flags de antes, inclusive `--enforce`**: sem ela o bloqueio sai (aviso `enforce_removed`).
3. Para promover a versão nova é preciso rodar o E2E nativo (`npm run e2e:hosts -- --host <id>`, gasta cota) e atualizar `provenVersions`, a matriz e o `CAPTURE.md`.

O `agy` se atualiza sozinho.

## 6. Atualização do Aether ou do Node

Os hooks guardam o caminho absoluto de `node` e de `bin.js`. Depois de mover o Aether, atualizar o Node ou trocar de versão: `aether host install --host <id>` (mesmas flags de antes, inclusive `--enforce`). No Codex, aprovar de novo em `/hooks`.

**Projeto movido, renomeado ou copiado:** o manifesto guarda a raiz antiga e deixa de ser confiável (`install` sai com `6`). O `project_id` padrão vem do caminho: um `install` sem flags muda o escopo, os arquivos de `.aether/providers/` deixam de valer (nada é injetado) e, com `--enforce`, toda ferramenta é negada. Na pasta nova, para cada host:

```bash
aether host uninstall --host <id> --json
```

O relatório traz `reinstall_with`, por exemplo `--workspace local --project orig-7d722c5c --role builder --enforce`. Acrescentar exatamente essas flags ao `install` (o `--enforce` só aparece se a instalação antiga o tinha):

```bash
aether host install --host <id> <flags de reinstall_with>
```

O `uninstall` retira só as entradas que o próprio Aether escreveria (aviso `manifest_root_mismatch`), sem restaurar nada do manifesto. Entrada editada por você fica (`modified_entry_kept`): apagar à mão. Se nenhuma for reconhecida, ele sai com `6` e a mensagem termina com `reinstall_with`: **copiar as flags**, seguir o passo 1 da §8, apagar o manifesto e instalar com elas.

- **Já desinstalou (ou reinstalou sem as flags):** o escopo antigo está no campo `scope` dos arquivos de `.aether/providers/`. Rodar `install` com os três valores em `--workspace`, `--project` e `--role`, mais `--enforce` se usava (os providers não registram isso).
- **Cópia que deve ser independente:** `uninstall` na cópia, `install` com um `--project` novo (mais `--enforce`, se `reinstall_with` o trouxe) e ajustar o `scope` de todos os arquivos de `.aether/providers/` da cópia.

## 7. Rollback

```bash
aether host uninstall --host <id> --json
```

| `action` | Significado |
| :--- | :--- |
| `restored` | Arquivo voltou byte a byte |
| `deleted` | O Aether tinha criado o arquivo |
| `edited` | O arquivo foi editado depois: só as entradas do Aether saíram |
| `manifest_only` | O arquivo já não existia |
| `not_installed` | Nada a fazer |

Se o arquivo do host estiver inválido, o `uninstall` sai com `2` e não muda nada: corrigir o JSON e repetir. Manifesto corrompido sai com `6`: seguir a seção 8. Os dados em `.aether/` ficam.

Apenas desligar o bloqueio: `aether host install --host <id>` sem `--enforce`.

## 8. Desinstalação manual (o `aether` sumiu da máquina)

1. Remover as entradas:

| Host | Arquivo | O que apagar |
| :--- | :--- | :--- |
| Claude Code | `.claude/settings.local.json` | grupos cujo `args` contém `"--host", "claude"` |
| Codex | `.codex/hooks.json` | grupos cujo `command` contém `hook run --host codex` |
| Copilot | `.github/hooks/aether.json` | o arquivo inteiro |
| Antigravity | `.agents/hooks.json` | a chave de topo `aether` |

2. Se o arquivo não foi editado desde a instalação, ele pode ser restaurado do manifesto (troque `claude` pelo host). Antes, confirme que o manifesto é seu: `git ls-files .aether` não pode listar nada e `config.path` tem de apontar para o arquivo da tabela **nesta** pasta.

```bash
node -e "const fs=require('fs'),p=require('path');const c=JSON.parse(fs.readFileSync('.aether/hosts/claude.json','utf8')).config;const r=p.relative(process.cwd(),c.path);if(!p.isAbsolute(c.path)||r.startsWith('..')||p.isAbsolute(r))throw new Error('manifesto de outra pasta: '+c.path);if(c.existed_before)fs.writeFileSync(c.path,Buffer.from(c.previous_content_base64,'base64'));else fs.rmSync(c.path,{force:true})"
```

Este comando **sobrescreve** o arquivo: edições feitas depois do `install` se perdem. Projeto movido: ele recusa; use só o passo 1.

3. Apagar `.aether/hosts/<host>.json`. Se for reinstalar depois, anotar antes `scope` e `enforce` desse arquivo (§6).

Instalação com `--scope user`: os mesmos passos sobre os arquivos globais do host, rodando no home; o manifesto fica em `~/.aether/hosts/`.

## 9. Verificação sem host e sem modelo

No repositório do Aether, após `npm run build`:

```bash
node scripts/e2e-hosts.mjs --install-proof
node scripts/run-gate.mjs hook-smoke
```

O primeiro compara o SHA-256 do arquivo de cada host antes, depois de instalar, de reinstalar e de desinstalar. O segundo mede `hook run` a frio (limite de 500 ms, até 3 tentativas).

`npm run e2e:hosts` usa os hosts reais, a conta e a cota do usuário (no máximo 3 chamadas com modelo por host). Não roda no CI.
