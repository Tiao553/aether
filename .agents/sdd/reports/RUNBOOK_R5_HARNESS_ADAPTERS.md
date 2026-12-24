# RUNBOOK: R5 Harness Adapters

> Operação dos hooks do Aether em Claude Code, Codex, Copilot CLI e Antigravity. Instalação e uso: [`docs/guides/agent-hosts.md`](../../../docs/guides/agent-hosts.md). Os comandos rodam na raiz do **projeto do usuário**, nunca neste repositório.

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
| `no_root` | Instalação de usuário em projeto sem `.aether/` | Criar `.aether/` (ou instalar no projeto) |
| Nada é injetado (`nothing_new`, `nothing_pending`) | Sem providers, escopo diferente do impresso no `install`, ou nada mudou | Conferir escopo com `status`; validar o arquivo com `aether contracts validate`; subir `revision` |
| `provider_unavailable` | Arquivo de provider inválido ou ilegível | Corrigir o arquivo; o evento seguinte volta a admitir |
| `blocked_required_context` | O item L0 não cabe no orçamento | Encurtar o handoff |
| `duplicate` / `already_handled` | O mesmo evento chegou duas vezes | Esperado |
| `session_busy` | Outro hook da mesma sessão em andamento | Esperado sob paralelismo; repete no próximo evento |
| `deadline` | O hook passou de 1,5 s (disco lento, antivírus, saída enorme) | Ver `latency_ms`; medir a máquina; nada foi bloqueado |
| `skipped_too_large` | Saída acima de 10 MiB | Esperado |
| Ferramenta negada sem motivo aparente | `--enforce` com autorização revogada, expirada ou de outro escopo | Ver `authorization_id` na telemetria; corrigir o arquivo ou reinstalar sem `--enforce` |
| `--enforce` não nega | Versão não provada, host atualizado ou autorização ausente/ilegível | Ver `enforce_active` e `warnings` |
| Copilot nega todas as ferramentas | `node` movido ou removido (`preToolUse` falha fechado no Copilot) | Reinstalar, desinstalar ou apagar `.github/hooks/aether.json` |

## 4. Banco travado

O hook espera 250 ms pelo lock. Se não conseguir, responde neutro (exit `0`) e registra o erro (`database is locked` ou `commit_failed`) em `stderr` e na telemetria, que não depende do SQLite.

1. Fechar o processo que segura o banco (outra sessão, cliente SQLite, `aether` em execução longa).
2. O próximo evento funciona sem intervenção. Não apagar `aether.db-wal` nem `aether.db-shm` com processos abertos.
3. `aether host install`/`uninstall` com exit `6` e a mensagem "Another host operation holds": esperar 10 s e repetir; o lock `.aether/hosts/.lock` é considerado morto depois disso.

## 5. Atualização do host

Versão nova = não verificada: o hook continua injetando e somando ponteiros, mas não nega nem troca saída.

1. `aether host status --host <id> --json` (avisos `host_version_changed`, `host_binary_changed`).
2. `aether host install --host <id>` atualiza o manifesto.
3. Para promover a versão nova é preciso rodar o E2E nativo (`npm run e2e:hosts -- --host <id>`, gasta cota) e atualizar `provenVersions`, a matriz e o `CAPTURE.md`.

O `agy` se atualiza sozinho.

## 6. Atualização do Aether ou do Node

Os hooks guardam o caminho absoluto de `node` e de `bin.js`. Depois de mover o repositório, atualizar o Node ou trocar de versão: `aether host install --host <id>` (mesmas flags de antes, inclusive `--enforce`). No Codex, aprovar de novo em `/hooks`.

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

2. Se o arquivo não foi editado desde a instalação, ele pode ser restaurado do manifesto (troque `claude` pelo host):

```bash
node -e "const fs=require('fs');const c=JSON.parse(fs.readFileSync('.aether/hosts/claude.json','utf8')).config;if(c.existed_before)fs.writeFileSync(c.path,Buffer.from(c.previous_content_base64,'base64'));else fs.rmSync(c.path,{force:true})"
```

Este comando **sobrescreve** o arquivo: edições feitas depois do `install` se perdem.

3. Apagar `.aether/hosts/<host>.json`.

Instalação com `--scope user`: os mesmos passos sobre os arquivos globais do host; o manifesto fica em `~/.aether/hosts/`.

## 9. Verificação sem host e sem modelo

No repositório do Aether, após `npm run build`:

```bash
node scripts/e2e-hosts.mjs --install-proof
node scripts/run-gate.mjs hook-smoke
```

O primeiro compara o SHA-256 do arquivo de cada host antes, depois de instalar, de reinstalar e de desinstalar. O segundo mede `hook run` a frio (limite de 500 ms, até 3 tentativas).

`npm run e2e:hosts` usa os hosts reais, a conta e a cota do usuário (no máximo 3 chamadas com modelo por host). Não roda no CI.
