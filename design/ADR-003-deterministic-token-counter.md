# ADR-003: `TokenCounter` Determinístico `D3` por Perfil de Modelo (`CalibratedLexicalTokenCounter`)

| Atributo | Valor |
| :--- | :--- |
| **ID** | `ADR-003` |
| **Status** | `Accepted (Calibrated R4.1)` |
| **Date** | `2026-12-22` |
| **Round** | `R1-CONTROL-PLANE-CORE` |
| **Deciders** | `design-agent` |
| **Validação Externa** | Context7 MCP (`/niieani/gpt-tokenizer`, `/dqbd/tiktoken`) + benchmark de startup R0 em Windows 11 (`node.exe` ~`253ms`, gate cold start `< 500ms`) |

---

## Contexto

O requisito **`AE-01`** da Arquitetura Aether `v0.4` exige contagem de tokens **100% determinística (`D3`)** parametrizada por `model_profile` para calcular `available_b`, `lacuna_target`, `soft_ceiling`, `used_tokens`, `lacuna_free_tokens` e decidir overflow de `L0` (`exit 3` — `BLOCKED_REQUIRED_CONTEXT`).

Além do determinismo bit-a-bit entre Windows 11, Linux e macOS, o Round 1 impõe restrições rígidas:
- **Zero chamadas de rede** (execução local-first / offline).
- **Zero addons nativos C++ (`node-gyp`) ou WASM obrigatório** no Windows 11.
- **Cold start CLI `< 500ms`** no Windows 11 (onde o startup base do `node.exe` já consome ~`253ms`, restando ~`247ms` para parse, validação, contagem e I/O).
- Suporte uniforme a **múltiplas famílias de modelos** (`claude-*`, `gpt-4o`/`gpt-4.1`/`gpt-5`/`o1`/`o3`/`o4`, `gpt-4`/`gpt-3.5`, `gemini-*` e perfis desconhecidos/`default`).

---

## Evidência Externa (Context7 MCP)

### 1. `gpt-tokenizer` (`/niieani/gpt-tokenizer`)
- Tokenizer BPE puro em JavaScript/TypeScript sem dependências nativas, exportando `encode`, `decode` e `countTokens`.
- `src/encoding/o200k_base.ts` instancia `o200k_base` (~200k ranks) e `src/encoding/cl100k_base.ts` instancia `cl100k_base` (100.256 ranks).
- **Limitação para default do MVP:** carrega tabelas de ranks multi-megabyte em cada invocação CLI efêmera (sem daemon residente), aumentando cold start e consumo de memória, e **continua sendo apenas uma aproximação para modelos não-OpenAI** como `claude-sonnet-4` (perfil padrão nas fixtures do Aether) e `gemini-*`.

### 2. `js-tiktoken` (`/dqbd/tiktoken`)
- Porta pura JS (`js-tiktoken/lite`) permitindo importar ranks específicos (`js-tiktoken/ranks/o200k_base`) com `new Tiktoken(o200k_base)`.
- **Limitação para default do MVP:** mesma restrição de ser específico aos vocabulários OpenAI (`gpt2`/`r50k_base`/`p50k_base`/`p50k_edit`/`cl100k_base`/`o200k_base`) e exigir carregamento/parsing de ranks a cada comando CLI curto.

---

## Decisão

1. **Port obrigatório (`src/ports/token-counter.ts`):**
   - Expor a interface fina `TokenCounter`:
     - `readonly strategyId: string`
     - `count(text: string, profile: ModelProfile): number`
     - `countStructured(value: unknown, profile: ModelProfile): number`
   - Nenhum módulo de `src/domain/` importa implementações concretas de tokenizer.

2. **Adapter padrão `D3` do MVP (`src/adapters/token-counter/calibrated-lexical.ts`):** **`CalibratedLexicalTokenCounter`**
   - **Segmentação léxica determinística Unicode-aware em UTF-8:**
     - Palavras alfanuméricas ASCII/Latin (`[A-Za-z0-9_]+`): `1` segmento para palavras até `4` chars; acima disso `Math.ceil(word.length / 4)` (reflete fragmentação subword típica de código e identificadores `snake_case`/`camelCase`).
     - Sequências numéricas longas (`[0-9]{1,3}`): `1` segmento por grupo de até `3` dígitos (compatível com tokenização de dígitos em BPE moderno).
     - Pontuação/operadores de código e delimitadores estruturais (`{`, `}`, `[`, `]`, `:`, `,`, `.`, `/`, `-`, `=`, etc.): contabilizados explicitamente para não subestimar JSON/stack traces/diffs.
     - Quebras de linha (`\n` / `\r\n`): `1` segmento por bloco de indentação/newline relevante.
     - Codepoints CJK e demais caracteres não-Latinos fora de ASCII: contagem conservadora (`1` segmento por caractere CJK / `0.75` arredondado por grupo não-Latino).
   - **Multiplicador conservador calibrado por família de `model_profile.id`** (comparação determinística em `profile.id.toLowerCase()`):
     | Família (`model_profile.id`) | Referência | Multiplicador |
     | :--- | :--- | :---: |
     | `claude-*` | Anthropic | `1.12` |
     | `gpt-4o`, `gpt-4.1`, `gpt-5`, `o1`, `o3`, `o4` | OpenAI `o200k` | `1.05` |
     | `gpt-4`, `gpt-3.5` | OpenAI `cl100k` | `1.08` |
     | `gemini-*` | Google Gemini | `1.10` |
     | Demais perfis (`default`) | Conservador | `1.15` |
   - **Fórmula determinística:**
     - `text.length === 0 ? 0 : Math.max(1, Math.ceil(rawSegments * familyMultiplier))`
   - **Contagem estruturada (`countStructured`):**
     - Serialização JSON canônica (chaves ordenadas recursivamente) + overhead estrutural fixo `ITEM_FRAMING_TOKENS = 4` por item.

3. **Invariante conservador de segurança:**
   - Uma superestimativa moderada (~`5–12%` acima do BPE real) protege proativamente contra overflow silencioso na janela do provedor remoto, com execução `< 1ms` para entradas de `100 KB`, zero dependências runtime extras no `package.json`, zero rede e reprodutibilidade bit-a-bit em qualquer SO.

4. **Seam de extensão futura (plug-in BPE exato OpenAI):**
   - Caso um consumer futuro exija contagem BPE exata para famílias OpenAI (ex.: auditoria de faturamento ou calibração no `R4`), basta adicionar um `GptTokenizerAdapter` (`gpt-tokenizer/encoding/o200k_base`) atrás do mesmo port `TokenCounter`, sem tocar em `src/domain/` ou `src/application/`.

---

## Alternativas Rejeitadas

1. **`gpt-tokenizer` como default:** rejeitada porque penaliza o cold start da CLI com parsing de tabelas de ranks multi-megabyte em toda execução efêmera e ainda é aproximação para `claude-*` e `gemini-*`.
2. **`js-tiktoken` / WASM como default:** rejeitada pelos mesmos motivos de cold start/vocabulário OpenAI e por introduzir artefatos de ranks ou runtime WASM desnecessários no MVP `D3`.
3. **API remota de contagem de tokens (ex.: endpoint de provider):** rejeitada porque viola determinismo offline `D3`, adiciona latência/falha de rede e quebra a independência do MVP `F1-A`.
4. **Heurística ingênua `Math.ceil(text.length / 4)`:** rejeitada porque subestima severamente JSON denso, código fonte, logs com tracebacks/paths, números longos e Unicode/CJK, além de ignorar `model_profile`.

---

## Consequências

- **Benefícios:** zero novas dependências de runtime; cold start `< 500ms` preservado no Windows 11; 100% determinístico `D3` e multi-plataforma; margem conservadora contra overflow de `L0`; contrato `TokenCounter` pronto para substituição seletiva futura.
- **Trade-offs aceitos:** não é tokenização BPE exata de um único vendor; a pequena superestimativa (~`5–12%`) pode acionar `BLOCKED_REQUIRED_CONTEXT` ou pressão de janela ligeiramente antes do limite físico exato — comportamento seguro e desejável no plano de controle do Aether.
- **Ações decorrentes:** implementar `src/ports/token-counter.ts`, `src/adapters/token-counter/calibrated-lexical.ts` e cobrir reprodutibilidade (`>= 100` repetições idênticas) + variação por família de modelo em `tests/unit/domain-control-plane.test.ts` (`AT-113`).

---

## Calibração Experimental (`R4.1` — `GAP-03`, Medições Reais)

> [!NOTE]
> **Status:** `Accepted (Calibrated R4.1)`. Executado em `2026-12-23` no Node `v24.19.0` (`win32/x64`) sobre o corpus reproduzível [tests/fixtures/token-corpus/](../tests/fixtures/token-corpus/) (`36` amostras, `18` domínios, `29.559` bytes UTF-8), com concordância exata (`0` divergências) entre `js-tiktoken/lite` e `gpt-tokenizer` em `o200k_base` e `cl100k_base`.

### Regras de Execução e Origem das Métricas
- **Comando de reprodução:** `node scripts/calibrate-token-counter.mjs` (ou `--json` / `npm run calibrate:tokens`).
- **Gerador do corpus:** `node tests/fixtures/token-corpus/generate-corpus.mjs` (`18` domínios: `python`, `typescript`, `rust`, `sql`, `portuguese`, `english`, `markdown`, `json`, `yaml`, `xml`, `git_diff`, `stack_trace`, `build_log`, `spark_log`, `long_identifiers`, `numbers_special`, `unicode_cjk_emoji`, `structured_messages`).
- **Origem das contagens:**
  - `estimated`: `CalibratedLexicalTokenCounter` (runtime `D3` offline; `0` imports BPE em `src/` ou `dist/`).
  - `reference`: `js-tiktoken/lite` (`^1.0.21`) e `gpt-tokenizer` (`^4.1.2`) exclusivamente em `devDependencies` (`o200k_base` e `cl100k_base`).
  - `observed`: contagem remota oficial de API do provider — obrigatoriamente **`"UNKNOWN"`**.

### Resumo Antes vs. Depois (`calibrated-lexical-v1` regex → `calibrated-lexical-v2` scanner single-pass)

| Família | Ref. BPE | `v1` Bias % | `v2` Bias % | `v1` MAPE % | `v2` MAPE % | `v1` Pior Subestim. | `v2` Pior Subestim. | `v1` Sub >15% | `v2` Sub >15% |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `claude-*` (`1.12`) | `cl100k_base` | `39.29%` | `15.71%` | `42.17%` | `17.2%` | `-30.77%` (`unicode_cjk_emoji`) | `-9.29%` (`portuguese`) | `2/36` | `0/36` |
| `gpt-4o/4.1/5/o*` (`1.05`) | `o200k_base` | `33.11%` | `11.62%` | `34.71%` | `12.97%` | `-24.1%` (`unicode_cjk_emoji`) | `-7.55%` (`numbers_special`) | `1/36` | `0/36` |
| `gpt-4/3.5` (`1.08`) | `cl100k_base` | `34.32%` | `11.64%` | `37.6%` | `14.22%` | `-33.33%` (`unicode_cjk_emoji`) | `-12.39%` (`portuguese`) | `2/36` | `0/36` |
| `gemini-*` (`1.10`) | `o200k_base` | `39.48%` | `16.87%` | `40.62%` | `17.26%` | `-20.48%` (`unicode_cjk_emoji`) | `-3.3%` (`numbers_special`) | `1/36` | `0/36` |
| `default` (`1.15`) | `o200k_base` | `45.73%` | `22.18%` | `46.67%` | `22.18%` | `-16.87%` (`unicode_cjk_emoji`) | `+0.94%` (`numbers_special`) | `1/36` | `0/36` |

### Tabela Completa Medida (`calibrated-lexical-v2`)

| Família (`mult`) | Ref. BPE | Erro Médio | MAE | Bias % | MAPE % | P95 \|Err\| | P99 \|Err\| | Pior Subestim. (tok / %) | Pior Superestim. (tok / %) | `observed` |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `claude-*` (`1.12`) | `o200k_base` | `44.5` | `44.72` | `18.97%` | `19.07%` | `159` | `271` | `-3` (`-1.42%`, `numbers_special`) | `+271` (`+104.61%`, `unicode_cjk_emoji`) | `"UNKNOWN"` |
| `claude-*` (`1.12`) | `cl100k_base` | `39.53` | `42.81` | `15.71%` | `17.2%` | `90` | `273` | `-21` (`-9.29%`, `portuguese`) | `+273` (`+54.06%`, `structured_messages`) | `"UNKNOWN"` |
| `gpt-4o/4.1/5/o*` (`1.05`) | `o200k_base` | `27.39` | `30.78` | `11.62%` | `12.97%` | `140` | `222` | `-21` (`-7.55%`, `numbers_special`) | `+222` (`+92.11%`, `unicode_cjk_emoji`) | `"UNKNOWN"` |
| `gpt-4o/4.1/5/o*` (`1.05`) | `cl100k_base` | `22.42` | `30.64` | `8.56%` | `12.1%` | `64` | `224` | `-34` (`-15.04%`, `portuguese`) | `+224` (`+44.36%`, `structured_messages`) | `"UNKNOWN"` |
| `gpt-4/3.5` (`1.08`) | `o200k_base` | `34.75` | `36.53` | `14.78%` | `15.47%` | `148` | `243` | `-12` (`-5.19%`, `numbers_special`) | `+243` (`+97.37%`, `unicode_cjk_emoji`) | `"UNKNOWN"` |
| `gpt-4/3.5` (`1.08`) | `cl100k_base` | `29.78` | `35.72` | `11.64%` | `14.22%` | `75` | `245` | `-28` (`-12.39%`, `portuguese`) | `+245` (`+48.51%`, `structured_messages`) | `"UNKNOWN"` |
| `gemini-*` (`1.10`) | `o200k_base` | `39.61` | `40.61` | `16.87%` | `17.26%` | `154` | `257` | `-7` (`-3.3%`, `numbers_special`) | `+257` (`+101.32%`, `unicode_cjk_emoji`) | `"UNKNOWN"` |
| `gemini-*` (`1.10`) | `cl100k_base` | `34.64` | `39.19` | `13.66%` | `15.67%` | `82` | `259` | `-24` (`-10.77%`, `unicode_cjk_emoji`) | `+259` (`+51.29%`, `structured_messages`) | `"UNKNOWN"` |
| `default` (`1.15`) | `o200k_base` | `51.97` | `51.97` | `22.18%` | `22.18%` | `168` | `292` | `2` (`+0.94%`, `numbers_special`) | `+292` (`+110.53%`, `unicode_cjk_emoji`) | `"UNKNOWN"` |
| `default` (`1.15`) | `cl100k_base` | `47` | `49.11` | `18.83%` | `19.8%` | `101` | `294` | `-15` (`-6.67%`, `unicode_cjk_emoji`) | `+294` (`+58.22%`, `structured_messages`) | `"UNKNOWN"` |

### Quebra por Domínio (`18` Domínios, `calibrated-lexical-v2`)

| Domínio | `n` | `gpt-4o` vs `o200k` Bias % | MAPE % | Pior Subestim. % | `claude-*` vs `cl100k` Bias % | MAPE % | Pior Subestim. % | `observed` |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `build_log` | `2` | `2.68%` | `2.68%` | `0.91%` | `10.75%` | `10.75%` | `10.7%` | `"UNKNOWN"` |
| `english` | `2` | `17.72%` | `17.72%` | `15%` | `27.31%` | `27.31%` | `24.24%` | `"UNKNOWN"` |
| `git_diff` | `2` | `10.12%` | `10.12%` | `5.99%` | `16.8%` | `16.8%` | `12.73%` | `"UNKNOWN"` |
| `json` | `2` | `12.29%` | `12.29%` | `5.56%` | `19.75%` | `19.75%` | `11.72%` | `"UNKNOWN"` |
| `long_identifiers` | `2` | `12.2%` | `12.2%` | `10.12%` | `18.45%` | `18.45%` | `16.15%` | `"UNKNOWN"` |
| `markdown` | `2` | `2.05%` | `4.47%` | `-2.43%` | `8.72%` | `8.72%` | `4.39%` | `"UNKNOWN"` |
| `numbers_special` | `2` | `3.06%` | `10.61%` | `-7.55%` | `11.79%` | `13.21%` | `-1.42%` | `"UNKNOWN"` |
| `portuguese` | `2` | `0.65%` | `2.7%` | `-2.04%` | `-7.9%` | `7.9%` | `-9.29%` | `"UNKNOWN"` |
| `python` | `2` | `16.85%` | `16.85%` | `14.53%` | `25.43%` | `25.43%` | `22.79%` | `"UNKNOWN"` |
| `rust` | `2` | `11.65%` | `11.65%` | `6.86%` | `20.13%` | `20.13%` | `14.55%` | `"UNKNOWN"` |
| `spark_log` | `2` | `-6.22%` | `6.22%` | `-6.5%` | `0.04%` | `0.35%` | `-0.31%` | `"UNKNOWN"` |
| `sql` | `2` | `3.04%` | `3.04%` | `0.53%` | `10.62%` | `10.62%` | `7.45%` | `"UNKNOWN"` |
| `stack_trace` | `2` | `11.79%` | `11.79%` | `8.97%` | `18.24%` | `18.24%` | `16.59%` | `"UNKNOWN"` |
| `structured_messages` | `2` | `28.89%` | `28.89%` | `14%` | `37.49%` | `37.49%` | `20.93%` | `"UNKNOWN"` |
| `typescript` | `2` | `15.81%` | `15.81%` | `8.12%` | `23.93%` | `23.93%` | `16.36%` | `"UNKNOWN"` |
| `unicode_cjk_emoji` | `2` | `46.05%` | `46.05%` | `0%` | `7.09%` | `16.32%` | `-9.23%` | `"UNKNOWN"` |
| `xml` | `2` | `6.56%` | `6.56%` | `5.28%` | `13.07%` | `13.07%` | `11.29%` | `"UNKNOWN"` |
| `yaml` | `2` | `13.88%` | `13.88%` | `12.12%` | `21.15%` | `21.15%` | `19.39%` | `"UNKNOWN"` |

### Latência (`102.207` bytes UTF-8) & Cold Start Comparativo

| Implementação | Mediana `100 KB` (ms) | P95 `100 KB` (ms) | Cold Start Mediana (ms) | Cold Start P95 (ms) |
| :--- | :---: | :---: | :---: | :---: |
| `calibrated-lexical-v1` (baseline regex) | `1.884` (`claude`) / `1.930` (`gpt-4o`) | `4.363` / `3.761` | `54.0` | `56.1` |
| **`calibrated-lexical-v2` (single-pass)** | **`0.656` (`claude`) / `0.654` (`gpt-4o`)** | **`0.738` / `0.828`** | **`61.3`** | **`62.3`** |
| `gpt-tokenizer` (`o200k_base`) | `10.767` | `12.219` | `200.1` | `206.6` |
| `js-tiktoken/lite` (`o200k_base`) | `69.619` | `93.464` | `558.4` | `621.1` |

### Análise da Reserva de Segurança & Decisão Final
- **Descobertas do baseline (`v1`):** o regex original superestimava prosa/código em `+33%` a `+91%`, subestimava `unicode_cjk_emoji` em `-24.1%` (`o200k`) a `-35.4%` (`cl100k`) e levava `1.884 ms` em payloads de `100 KB` (acima da meta `< 1 ms`).
- **Ajuste cirúrgico (`v2`):** substituição por scanner single-pass UTF-16 sem alocações regex, mantendo os multiplicadores de família inalterados (`1.12`, `1.05`, `1.08`, `1.10`, `1.15`), corrigindo pares substitutos/emojis (`2.75`), CJK (`1.05`), scripts não-Latinos (`0.95`), palavras ASCII/Latin-ext (`<= 7` chars = `1`), indentação e newlines.
- **Cobertura da margem `lacuna_ratio = 0.15`:** na codificação preferencial de cada família, **`0/36` amostras** foram subestimadas acima de `15%` (pior caso: `-12.39%` em `gpt-4/3.5`, `-9.29%` em `claude-*`, `-7.55%` em `gpt-4o`, `-3.3%` em `gemini-*`, `+0.94%` em `default`).
- **Invariante de performance:** `0.65 ms` mediana em `100 KB` (`16×` mais rápido que `gpt-tokenizer` e `106×` mais rápido que `js-tiktoken`); cold start `61.3 ms` (`3.3×` mais rápido que `gpt-tokenizer` e `9.1×` mais rápido que `js-tiktoken`, que sozinho excede o orçamento de `< 500 ms` do CLI no Windows 11).
- **Decisão:** manter `CalibratedLexicalTokenCounter` (`calibrated-lexical-v2`) como adapter padrão `D3` sem dependências BPE no bundle `dist/`.
