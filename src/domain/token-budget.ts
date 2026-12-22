export interface ModelProfile {
  readonly id: string;
  readonly input_limit: number;
  readonly output_reserve: number;
  readonly lacuna_ratio: number;
}

export interface BudgetLimits {
  readonly available_b: number;
  readonly lacuna_target: number;
  readonly soft_ceiling: number;
}

export class InvalidBudgetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidBudgetError';
  }
}

export function computeBudgetLimits(profile: ModelProfile): BudgetLimits {
  if (!Number.isInteger(profile.input_limit) || profile.input_limit < 1024) {
    throw new InvalidBudgetError(
      `model_profile.input_limit inválido: esperado inteiro >= 1024, recebido ${profile.input_limit}`,
    );
  }
  if (!Number.isInteger(profile.output_reserve) || profile.output_reserve < 0) {
    throw new InvalidBudgetError(
      `model_profile.output_reserve inválido: esperado inteiro >= 0, recebido ${profile.output_reserve}`,
    );
  }
  if (
    !Number.isFinite(profile.lacuna_ratio) ||
    profile.lacuna_ratio < 0.05 ||
    profile.lacuna_ratio > 0.8
  ) {
    throw new InvalidBudgetError(
      `model_profile.lacuna_ratio inválido: esperado número em [0.05, 0.8], recebido ${profile.lacuna_ratio}`,
    );
  }

  const availableB = profile.input_limit - profile.output_reserve;
  if (availableB <= 0) {
    throw new InvalidBudgetError(
      `Orçamento útil inválido: available_b (${availableB}) deve ser > 0 (input_limit=${profile.input_limit}, output_reserve=${profile.output_reserve}).`,
    );
  }

  const lacunaTarget = Math.floor(availableB * profile.lacuna_ratio);
  const softCeiling = availableB - lacunaTarget;

  return {
    available_b: availableB,
    lacuna_target: lacunaTarget,
    soft_ceiling: softCeiling,
  };
}

export function computeLacunaFreeTokens(availableB: number, usedTokens: number): number {
  return Math.max(0, availableB - usedTokens);
}
