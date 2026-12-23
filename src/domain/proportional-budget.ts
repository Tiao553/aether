import type { ContextLayer } from './layers.js';
import { InvalidBudgetError, type ModelProfile } from './token-budget.js';

export type FramingMode = 'per_item' | 'global_envelope';

export const STANDARD_WINDOW_PROFILES = [32_768, 131_072, 200_000, 1_000_000] as const;

export interface LayerTokenBreakdown {
  readonly L0: number;
  readonly L1: number;
  readonly L2: number;
  readonly L3: number;
}

export interface LayerRatioBreakdown {
  readonly L0: number;
  readonly L1: number;
  readonly L2: number;
  readonly L3: number;
}

export interface ProportionalBudgetInput {
  readonly profile: ModelProfile;
  readonly layerTokens: LayerTokenBreakdown;
  readonly framingMode?: FramingMode | undefined;
  readonly globalFramingOverheadTokens?: number | undefined;
  readonly cwndL3?: number | undefined;
}

export interface ProportionalBudgetSnapshot {
  readonly profile_id: string;
  readonly input_limit: number;
  readonly output_reserve: number;
  readonly framing_mode: FramingMode;
  readonly global_framing_overhead_applied: number;
  readonly per_item_framing_included: boolean;
  readonly physical_ceiling: number;
  readonly available_b: number;
  readonly lacuna_ratio: number;
  readonly lacuna_target: number;
  readonly soft_ceiling: number;
  readonly used_tokens: number;
  readonly lacuna_free_tokens: number;
  readonly pressure_ratio: number;
  readonly overflow_detected: boolean;
  readonly layer_tokens: LayerTokenBreakdown;
  readonly layer_ratio: LayerRatioBreakdown;
  readonly fixed_non_l3_tokens: number;
  readonly raw_l3_headroom: number;
  readonly effective_l3_budget: number;
}

function round6(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function assertNonNegativeInt(value: number, label: string): void {
  if (!Number.isInteger(value) || value < 0) {
    throw new InvalidBudgetError(
      `${label} inválido: esperado inteiro >= 0, recebido ${value}`,
    );
  }
}

export function computeProportionalBudget(
  input: ProportionalBudgetInput,
): ProportionalBudgetSnapshot {
  const { profile, layerTokens } = input;
  const framingMode: FramingMode = input.framingMode ?? 'per_item';
  const rawGlobalFraming = input.globalFramingOverheadTokens ?? 0;

  if (!Number.isInteger(profile.input_limit) || profile.input_limit < 1024) {
    throw new InvalidBudgetError(
      `model_profile.input_limit inválido: esperado inteiro >= 1024, recebido ${profile.input_limit}`,
    );
  }
  assertNonNegativeInt(profile.output_reserve, 'model_profile.output_reserve');
  assertNonNegativeInt(rawGlobalFraming, 'globalFramingOverheadTokens');
  assertNonNegativeInt(layerTokens.L0, 'layerTokens.L0');
  assertNonNegativeInt(layerTokens.L1, 'layerTokens.L1');
  assertNonNegativeInt(layerTokens.L2, 'layerTokens.L2');
  assertNonNegativeInt(layerTokens.L3, 'layerTokens.L3');

  if (
    !Number.isFinite(profile.lacuna_ratio) ||
    profile.lacuna_ratio < 0.05 ||
    profile.lacuna_ratio > 0.8
  ) {
    throw new InvalidBudgetError(
      `model_profile.lacuna_ratio inválido: esperado número em [0.05, 0.8], recebido ${profile.lacuna_ratio}`,
    );
  }

  // Zero dupla contagem: global_envelope desconta uma única vez no teto;
  // per_item assume overhead já embutido em cada item pelo TokenCounter.
  const appliedGlobalFraming = framingMode === 'global_envelope' ? rawGlobalFraming : 0;
  const rawPhysical = profile.input_limit - profile.output_reserve - appliedGlobalFraming;
  if (rawPhysical <= 0) {
    throw new InvalidBudgetError(
      `Orçamento físico inválido: physical_ceiling (${rawPhysical}) deve ser > 0 (input_limit=${profile.input_limit}, output_reserve=${profile.output_reserve}, global_framing=${appliedGlobalFraming}).`,
    );
  }

  const availableB = Math.max(1, rawPhysical);
  const lacunaTarget = Math.floor(availableB * profile.lacuna_ratio);
  const softCeiling = availableB === 1 ? 0 : Math.min(availableB - 1, availableB - lacunaTarget);

  const usedTokens = layerTokens.L0 + layerTokens.L1 + layerTokens.L2 + layerTokens.L3;
  const lacunaFreeTokens = Math.max(0, availableB - usedTokens);
  // Sem truncamento em 1.0 para detectar overflow real (> 1.0).
  const pressureRatio = round6(usedTokens / availableB);
  const fixedNonL3Tokens = layerTokens.L0 + layerTokens.L1 + layerTokens.L2;
  const rawL3Headroom = Math.max(0, softCeiling - fixedNonL3Tokens);
  const effectiveL3Budget =
    input.cwndL3 !== undefined
      ? Math.min(Math.max(0, Math.floor(input.cwndL3)), rawL3Headroom)
      : rawL3Headroom;

  return {
    profile_id: profile.id,
    input_limit: profile.input_limit,
    output_reserve: profile.output_reserve,
    framing_mode: framingMode,
    global_framing_overhead_applied: appliedGlobalFraming,
    per_item_framing_included: framingMode === 'per_item',
    physical_ceiling: rawPhysical,
    available_b: availableB,
    lacuna_ratio: profile.lacuna_ratio,
    lacuna_target: lacunaTarget,
    soft_ceiling: softCeiling,
    used_tokens: usedTokens,
    lacuna_free_tokens: lacunaFreeTokens,
    pressure_ratio: pressureRatio,
    overflow_detected: usedTokens > availableB,
    layer_tokens: { ...layerTokens },
    layer_ratio: {
      L0: round6(layerTokens.L0 / availableB),
      L1: round6(layerTokens.L1 / availableB),
      L2: round6(layerTokens.L2 / availableB),
      L3: round6(layerTokens.L3 / availableB),
    },
    fixed_non_l3_tokens: fixedNonL3Tokens,
    raw_l3_headroom: rawL3Headroom,
    effective_l3_budget: effectiveL3Budget,
  };
}

export function sumLayerTokensByLayer(
  items: ReadonlyArray<{ readonly layer: ContextLayer; readonly tokens: number }>,
): LayerTokenBreakdown {
  let L0 = 0;
  let L1 = 0;
  let L2 = 0;
  let L3 = 0;
  for (const item of items) {
    if (item.layer === 'L0') L0 += item.tokens;
    else if (item.layer === 'L1') L1 += item.tokens;
    else if (item.layer === 'L2') L2 += item.tokens;
    else L3 += item.tokens;
  }
  return { L0, L1, L2, L3 };
}
