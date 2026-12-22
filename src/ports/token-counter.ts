import type { ModelProfile } from '../domain/token-budget.js';

export interface TokenCounter {
  readonly strategyId: string;
  count(text: string, profile: ModelProfile): number;
  countStructured(value: unknown, profile: ModelProfile): number;
}
