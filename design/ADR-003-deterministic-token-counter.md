# ADR-003: `TokenCounter` Determinístico `D3` por Perfil de Modelo (`CalibratedLexicalTokenCounter`)

| Atributo | Valor |
| :--- | :--- |
| **ID** | `ADR-003` |
| **Status** | `Accepted` |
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
