import { computeBudgetLimits, type ModelProfile } from './token-budget.js';

export interface LacunaThresholds {
  readonly available_b: number;
  readonly lacuna_target: number;
  readonly soft_ceiling: number;
  readonly exit_ceiling: number;
  readonly compaction_prefix_limit: number;
  readonly hysteresis_margin_tokens: number;
}

export const COMPACTION_PREFIX_RATIO = 0.85;
export const DEFAULT_HYSTERESIS_RATIO = 0.1;

export function computeLacunaThresholds(
  profile: ModelProfile,
  hysteresisRatio: number = DEFAULT_HYSTERESIS_RATIO,
): LacunaThresholds {
  if (!Number.isFinite(hysteresisRatio) || hysteresisRatio < 0 || hysteresisRatio >= 1) {
    throw new Error(
      `hysteresisRatio inválido: esperado número em [0, 1), recebido ${hysteresisRatio}`,
    );
  }
  const limits = computeBudgetLimits(profile);
  const rawMargin = Math.floor(limits.lacuna_target * hysteresisRatio);
  const margin =
    limits.soft_ceiling > 0 ? Math.max(1, Math.min(rawMargin, limits.soft_ceiling)) : 0;

  return {
    available_b: limits.available_b,
    lacuna_target: limits.lacuna_target,
    soft_ceiling: limits.soft_ceiling,
    exit_ceiling: Math.max(0, limits.soft_ceiling - margin),
    compaction_prefix_limit: Math.ceil(limits.available_b * COMPACTION_PREFIX_RATIO),
    hysteresis_margin_tokens: margin,
  };
}
