# ADR-005: `COMPACTION` 100% `D3` Puro no MVP (`checkpoint + renew`) e Seam para Extensão `D2` Futura

| Atributo | Valor |
| :--- | :--- |
| **ID** | `ADR-005` |
| **Status** | `Accepted` |
| **Date** | `2026-12-23` |
| **Round** | `R2-TCP-AIMD-OUTPUT-PLANE` (`AE-02`) — prepara `R4-CONTINUITY-TELEMETRY` (`AE-07`) |
| **Deciders** | `design-agent` |
| **Validação Externa** | Alinhado à Arquitetura Aether `v0.4` (`AE-02`), `BRAINSTORM_AETHER_CLI.md`, `ROUND_CONTROL.md` (Seção 6 — Cortes YAGNI) e `DEFINE_R2_TCP_AIMD_OUTPUT_PLANE.md` |

---

## Contexto

Quando a janela ativa atinge pressão estrutural que não pode ser resolvida apenas dobrando a cauda `L3` — especificamente quando:
1. O prefixo estável `L0 + L1` ocupa `>= ceil(0.85 * available_b)`, **ou**
2. Todos os itens `L3` dobráveis já foram dobrados/omitidos em um `safe_boundary` e ainda assim `used_tokens > soft_ceiling` —

o controlador `TCP/AIMD + Lacuna` precisa transitar para o estado **`COMPACTION`**.

Há duas abordagens conhecidas na indústria:
- **Modo `D2` (resumo semântico por LLM):** gera resumos livres do histórico, mas introduz custo financeiro, latência de rede, não-determinismo, risco de alucinação/omissão silenciosa de erros ou restrições `L0` e dependência de credenciais de provedor.
- **Modo `D3` (`checkpoint + renew` determinístico):** sinaliza deterministicamente a necessidade de encerrar/renovar a sessão a partir de um checkpoint estruturado e auditável, preservando `L0+L1` intactos, com custo zero de inferência e reprodutibilidade bit-a-bit.

O MVP F1-A exige determinismo **100% `D3`** sem acoplar qualquer SDK ou chamada LLM.

---

## Decisão

### 1. `COMPACTION` no MVP F1-A é Estritamente `D3` Puro

- A transição para `COMPACTION` no Round 2 **não executa** resumo semântico, **não invoca** rede/LLM e **não gera** texto livre.
- Comportamento determinístico quando `COMPACTION` é acionado:
  - Preserva `100%` de `L0` (`mode: "full"`) e estabilidade byte/ordem de `L0 + L1` (`cache_prefix_intact: true`).
  - Define `window_state = "COMPACTION"`.
  - Emite sinalização explícita e estruturada:
    - `checkpoint_renew_required: true`
    - `compaction_mode: "D3"`
    - `compaction_reason`: `"l0_l1_prefix_saturated"` (quando `tokens(L0) + tokens(L1) >= ceil(0.85 * available_b)`) **ou** `"l3_exhausted_at_safe_boundary"` (quando `safe_boundary === true` e não restam itens `L3` dobráveis com `used_tokens > soft_ceiling`).
- Quando `tokens(L0) > available_b`, o estado é **`CRITICAL`** (não `COMPACTION`), retornando `status: "blocked"` e **exit `3`**, sem mutação parcial no SQLite.
- A materialização completa do comando `aether session checkpoint|restore --json` com revalidação runtime de `TaskAuthorization/v3` permanece isolada no **Round 4 (`R4-CONTINUITY-TELEMETRY`)**; no Round 2, `COMPACTION` apenas **persiste o estado e sinaliza** `checkpoint_renew_required: true`.

### 2. Seam Arquitetural para Eventual Modo `D2` Pós-MVP (Zero Acoplamento no MVP)

Para permitir uma extensão opcional futura sem reescrever `src/domain/` nem `src/application/window-control.ts`, definir um port mínimo em `src/ports/compaction-strategy.ts`:

```ts
export type CompactionMode = 'D3' | 'D2';

export type CompactionReason =
  | 'l0_l1_prefix_saturated'
  | 'l3_exhausted_at_safe_boundary';

export interface CompactionPlanInput {
  readonly session_id: string;
  readonly revision: number;
  readonly reason: CompactionReason;
  readonly available_b: number;
  readonly soft_ceiling: number;
  readonly used_tokens: number;
  readonly l0_tokens: number;
  readonly l1_tokens: number;
  readonly prefix_digest: string;
}

export interface CompactionPlan {
  readonly mode: CompactionMode;
  readonly action: 'checkpoint_and_renew' | 'summarize_and_checkpoint';
  readonly checkpoint_renew_required: boolean;
  readonly reason: CompactionReason;
  readonly preserves_prefix_digest: true;
}

export interface CompactionStrategy {
  readonly mode: CompactionMode;
  plan(input: CompactionPlanInput): CompactionPlan;
}
```

- **Única implementação permitida no Round 2:** `DeterministicD3CompactionStrategy` (`src/application/window-control.ts` ou `src/domain/state-machine.ts`), que sempre retorna:
  - `mode: 'D3'`
  - `action: 'checkpoint_and_renew'`
  - `checkpoint_renew_required: true`
  - `preserves_prefix_digest: true`
- **Restrições rígidas de escopo no MVP F1-A:**
  - **Proibido** adicionar dependências LLM (`openai`, `@anthropic-ai/sdk`, `@google/genai`, etc.) ao `package.json`.
  - **Proibido** criar adapter `D2` falso/stub ou flags CLI ocultas que acionem rede.
  - Qualquer adoção futura de `D2` exige **novo ADR dedicado**, opt-in explícito do usuário, auditoria de custo/redaction e prova de que `L0` nunca é alterado nem omitido.

---

## Alternativas Rejeitadas

1. **Incluir resumo LLM `D2` opcional já no Round 2:** rejeitada porque viola os cortes YAGNI (`ROUND_CONTROL.md` Seção 6), introduz dependências de rede/SDKs/chaves de API, degrada o determinismo `D3` e impede medir o baseline puro do MVP F1-A.
2. **Acoplar lógica `checkpoint + renew` diretamente em string ad-hoc sem port `CompactionStrategy`:** rejeitada porque forçaria refatoração no `R4` ou em futura evolução `D2`.
3. **Permitir que `COMPACTION` descarte ou comprima itens `L0`/`L1` automaticamente:** rejeitada porque viola o invariante pétreo de `L0` inviolável (`mode: "full"`) e invalida o prefixo de KV Cache (`L0+L1`).

---

## Consequências

- **Benefícios:** `COMPACTION` 100% determinístico, offline, testável por `fast-check` em microssegundos e com custo zero; seam explícito e enxuto pronto para o Round 4 (`checkpoint + renew`) e para eventual ADR pós-MVP de modo `D2`; zero vazamento de dependências externas.
- **Trade-offs aceitos:** sessões cujo prefixo `L0+L1` atinge `>= 85%` de `available_b` precisam ser renovadas via checkpoint no harness/Round 4 em vez de compactadas semanticamente *in-place*.
- **Ações decorrentes:** implementar `src/ports/compaction-strategy.ts`, `src/domain/state-machine.ts` e `src/application/window-control.ts`, cobrindo `AT-209`, `AT-210` e `AT-211` no Round 2.
