import type { CompactionReason } from '../domain/state-machine.js';

export type CompactionMode = 'D3' | 'D2';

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
