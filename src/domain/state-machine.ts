import type { WindowState } from './layers.js';
import type { LacunaThresholds } from './lacuna-policy.js';

export type CompactionReason =
  | 'l0_l1_prefix_saturated'
  | 'l3_exhausted_at_safe_boundary';

export interface WindowStateEvaluationInput {
  readonly previousState: WindowState;
  readonly previousStableTurnsUnderExit: number;
  readonly previousCompactionReason?: CompactionReason | null | undefined;
  readonly minStableTurns: number;
  readonly l0Tokens: number;
  readonly l1Tokens: number;
  readonly usedTokens: number;
  readonly safeBoundary: boolean;
  readonly l3Exhausted: boolean;
  readonly thresholds: LacunaThresholds;
}

export interface WindowStateEvaluationResult {
  readonly nextState: WindowState;
  readonly stableTurnsUnderExit: number;
  readonly checkpointRenewRequired: boolean;
  readonly compactionMode: 'D3';
  readonly compactionReason: CompactionReason | null;
}

export function evaluateWindowState(
  input: WindowStateEvaluationInput,
): WindowStateEvaluationResult {
  const {
    previousState,
    previousStableTurnsUnderExit,
    previousCompactionReason,
    minStableTurns,
    l0Tokens,
    l1Tokens,
    usedTokens,
    safeBoundary,
    l3Exhausted,
    thresholds,
  } = input;

  const normalizedMinStable = Math.max(1, Math.floor(minStableTurns));
  const prefixTokens = l0Tokens + l1Tokens;

  // 1. L0 exceeds available_b -> CRITICAL (exit 3, blocked)
  if (l0Tokens > thresholds.available_b) {
    return {
      nextState: 'CRITICAL',
      stableTurnsUnderExit: 0,
      checkpointRenewRequired: false,
      compactionMode: 'D3',
      compactionReason: null,
    };
  }

  // 2. L0 + L1 >= ceil(0.85 * available_b) -> COMPACTION D3 (checkpoint + renew)
  if (prefixTokens >= thresholds.compaction_prefix_limit) {
    return {
      nextState: 'COMPACTION',
      stableTurnsUnderExit: 0,
      checkpointRenewRequired: true,
      compactionMode: 'D3',
      compactionReason:
        previousCompactionReason ??
        (l3Exhausted && usedTokens > thresholds.soft_ceiling
          ? 'l3_exhausted_at_safe_boundary'
          : 'l0_l1_prefix_saturated'),
    };
  }

  // 3. L3 exhausted at safe_boundary while above soft_ceiling -> COMPACTION D3
  if (safeBoundary && l3Exhausted && usedTokens > thresholds.soft_ceiling) {
    return {
      nextState: 'COMPACTION',
      stableTurnsUnderExit: 0,
      checkpointRenewRequired: true,
      compactionMode: 'D3',
      compactionReason: 'l3_exhausted_at_safe_boundary',
    };
  }

  // 4. Exceeds soft_ceiling -> MICRO_PRESSURE
  if (usedTokens > thresholds.soft_ceiling) {
    return {
      nextState: 'MICRO_PRESSURE',
      stableTurnsUnderExit: 0,
      checkpointRenewRequired: false,
      compactionMode: 'D3',
      compactionReason: null,
    };
  }

  // 5 & 6. Hysteresis when currently in MICRO_PRESSURE
  if (previousState === 'MICRO_PRESSURE') {
    if (usedTokens <= thresholds.exit_ceiling) {
      const stableTurns = Math.max(0, previousStableTurnsUnderExit) + 1;
      if (stableTurns >= normalizedMinStable) {
        return {
          nextState: 'FLOW_NORMAL',
          stableTurnsUnderExit: stableTurns,
          checkpointRenewRequired: false,
          compactionMode: 'D3',
          compactionReason: null,
        };
      }
      return {
        nextState: 'MICRO_PRESSURE',
        stableTurnsUnderExit: stableTurns,
        checkpointRenewRequired: false,
        compactionMode: 'D3',
        compactionReason: null,
      };
    }
    // Dead band (exit_ceiling, soft_ceiling]: keep MICRO_PRESSURE (anti-oscillation)
    return {
      nextState: 'MICRO_PRESSURE',
      stableTurnsUnderExit: 0,
      checkpointRenewRequired: false,
      compactionMode: 'D3',
      compactionReason: null,
    };
  }

  // 7. Recovery from COMPACTION once prefix < 85% and used <= exit_ceiling
  if (previousState === 'COMPACTION') {
    if (prefixTokens < thresholds.compaction_prefix_limit && usedTokens <= thresholds.exit_ceiling) {
      return {
        nextState: 'FLOW_NORMAL',
        stableTurnsUnderExit: 1,
        checkpointRenewRequired: false,
        compactionMode: 'D3',
        compactionReason: null,
      };
    }
    return {
      nextState: 'COMPACTION',
      stableTurnsUnderExit: 0,
      checkpointRenewRequired: true,
      compactionMode: 'D3',
      compactionReason:
        previousCompactionReason ??
        (l3Exhausted && usedTokens > thresholds.soft_ceiling
          ? 'l3_exhausted_at_safe_boundary'
          : 'l0_l1_prefix_saturated'),
    };
  }

  // 8. Default FLOW_NORMAL (stays FLOW_NORMAL inside dead band)
  const stableTurns = usedTokens <= thresholds.exit_ceiling ? Math.max(0, previousStableTurnsUnderExit) + 1 : 0;
  return {
    nextState: 'FLOW_NORMAL',
    stableTurnsUnderExit: stableTurns,
    checkpointRenewRequired: false,
    compactionMode: 'D3',
    compactionReason: null,
  };
}
