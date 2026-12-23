import {
  DEFAULT_HYSTERESIS_RATIO,
  computeLacunaThresholds,
  type LacunaThresholds,
} from './lacuna-policy.js';
import type { WindowState } from './layers.js';
import { evaluateWindowState, type CompactionReason } from './state-machine.js';
import { computeLacunaFreeTokens, type ModelProfile } from './token-budget.js';

export type TcpWindowAction =
  | 'critical_blocked'
  | 'compaction_required'
  | 'multiplicative_decrease'
  | 'additive_increase'
  | 'hold';

export interface TcpWindowConfig {
  readonly beta: number;
  readonly additive_increase_ratio: number;
  readonly hysteresis_ratio: number;
  readonly min_stable_turns: number;
}

export const DEFAULT_TCP_WINDOW_CONFIG: TcpWindowConfig = {
  beta: 0.5,
  additive_increase_ratio: 0.05,
  hysteresis_ratio: DEFAULT_HYSTERESIS_RATIO,
  min_stable_turns: 1,
};

export interface TcpWindowState {
  readonly window_state: WindowState;
  readonly cwnd_l3: number;
  readonly ssthresh_l3: number;
  readonly stable_turns_under_exit: number;
  readonly last_used_tokens: number;
}

export interface TcpWindowMetrics {
  readonly l0_tokens: number;
  readonly l1_tokens: number;
  readonly l2_tokens: number;
  readonly l3_tokens: number;
  readonly safe_boundary: boolean;
  readonly l3_exhausted: boolean;
  readonly previous_compaction_reason?: CompactionReason | null | undefined;
}

export interface TcpWindowStepResult {
  readonly previous_state: WindowState;
  readonly next_state: TcpWindowState;
  readonly thresholds: LacunaThresholds;
  readonly used_tokens: number;
  readonly lacuna_free_tokens: number;
  readonly deficit_tokens: number;
  readonly target_l3_tokens: number;
  readonly action: TcpWindowAction;
  readonly checkpoint_renew_required: boolean;
  readonly compaction_mode: 'D3';
  readonly compaction_reason: CompactionReason | null;
}

export function createInitialTcpWindowState(profile: ModelProfile): TcpWindowState {
  const thresholds = computeLacunaThresholds(profile, DEFAULT_TCP_WINDOW_CONFIG.hysteresis_ratio);
  return {
    window_state: 'FLOW_NORMAL',
    cwnd_l3: thresholds.soft_ceiling,
    ssthresh_l3: thresholds.soft_ceiling,
    stable_turns_under_exit: 0,
    last_used_tokens: 0,
  };
}

export function tcpWindowStep(
  profile: ModelProfile,
  prev: TcpWindowState,
  metrics: TcpWindowMetrics,
  config: TcpWindowConfig = DEFAULT_TCP_WINDOW_CONFIG,
): TcpWindowStepResult {
  const thresholds = computeLacunaThresholds(profile, config.hysteresis_ratio);
  const usedTokens =
    Math.max(0, metrics.l0_tokens) +
    Math.max(0, metrics.l1_tokens) +
    Math.max(0, metrics.l2_tokens) +
    Math.max(0, metrics.l3_tokens);
  const fixedNonL3 =
    Math.max(0, metrics.l0_tokens) +
    Math.max(0, metrics.l1_tokens) +
    Math.max(0, metrics.l2_tokens);
  const maxL3 = Math.max(0, thresholds.soft_ceiling - fixedNonL3);
  const lacunaFreeTokens = computeLacunaFreeTokens(thresholds.available_b, usedTokens);

  const evaluation = evaluateWindowState({
    previousState: prev.window_state,
    previousStableTurnsUnderExit: prev.stable_turns_under_exit,
    previousCompactionReason: metrics.previous_compaction_reason ?? null,
    minStableTurns: config.min_stable_turns,
    l0Tokens: Math.max(0, metrics.l0_tokens),
    l1Tokens: Math.max(0, metrics.l1_tokens),
    usedTokens,
    safeBoundary: metrics.safe_boundary,
    l3Exhausted: metrics.l3_exhausted,
    thresholds,
  });

  if (evaluation.nextState === 'CRITICAL') {
    return {
      previous_state: prev.window_state,
      next_state: {
        window_state: 'CRITICAL',
        cwnd_l3: 0,
        ssthresh_l3: Math.max(0, Math.floor(prev.cwnd_l3 * config.beta)),
        stable_turns_under_exit: 0,
        last_used_tokens: usedTokens,
      },
      thresholds,
      used_tokens: usedTokens,
      lacuna_free_tokens: lacunaFreeTokens,
      deficit_tokens: Math.max(0, metrics.l0_tokens - thresholds.available_b),
      target_l3_tokens: 0,
      action: 'critical_blocked',
      checkpoint_renew_required: false,
      compaction_mode: 'D3',
      compaction_reason: null,
    };
  }

  if (evaluation.nextState === 'COMPACTION') {
    return {
      previous_state: prev.window_state,
      next_state: {
        window_state: 'COMPACTION',
        cwnd_l3: 0,
        ssthresh_l3: Math.max(0, Math.floor(prev.cwnd_l3 * config.beta)),
        stable_turns_under_exit: 0,
        last_used_tokens: usedTokens,
      },
      thresholds,
      used_tokens: usedTokens,
      lacuna_free_tokens: lacunaFreeTokens,
      deficit_tokens: Math.max(0, usedTokens - thresholds.soft_ceiling),
      target_l3_tokens: 0,
      action: 'compaction_required',
      checkpoint_renew_required: true,
      compaction_mode: 'D3',
      compaction_reason: evaluation.compactionReason,
    };
  }

  if (usedTokens > thresholds.soft_ceiling) {
    const deficitTokens = usedTokens - thresholds.soft_ceiling;
    const targetL3 = Math.min(maxL3, Math.max(0, metrics.l3_tokens - deficitTokens));
    const nextSsthresh = Math.max(
      0,
      Math.floor(Math.max(prev.cwnd_l3, metrics.l3_tokens) * config.beta),
    );
    const nextCwnd = Math.min(maxL3, Math.min(nextSsthresh, targetL3));

    return {
      previous_state: prev.window_state,
      next_state: {
        window_state: evaluation.nextState,
        cwnd_l3: nextCwnd,
        ssthresh_l3: nextSsthresh,
        stable_turns_under_exit: evaluation.stableTurnsUnderExit,
        last_used_tokens: usedTokens,
      },
      thresholds,
      used_tokens: usedTokens,
      lacuna_free_tokens: lacunaFreeTokens,
      deficit_tokens: deficitTokens,
      target_l3_tokens: targetL3,
      action: 'multiplicative_decrease',
      checkpoint_renew_required: false,
      compaction_mode: 'D3',
      compaction_reason: null,
    };
  }

  if (evaluation.nextState === 'FLOW_NORMAL' && usedTokens <= thresholds.exit_ceiling) {
    const stepAi = Math.max(128, Math.floor(thresholds.lacuna_target * config.additive_increase_ratio));
    const nextCwnd = Math.min(maxL3, prev.cwnd_l3 + stepAi);

    return {
      previous_state: prev.window_state,
      next_state: {
        window_state: 'FLOW_NORMAL',
        cwnd_l3: nextCwnd,
        ssthresh_l3: prev.ssthresh_l3,
        stable_turns_under_exit: evaluation.stableTurnsUnderExit,
        last_used_tokens: usedTokens,
      },
      thresholds,
      used_tokens: usedTokens,
      lacuna_free_tokens: lacunaFreeTokens,
      deficit_tokens: 0,
      target_l3_tokens: maxL3,
      action: 'additive_increase',
      checkpoint_renew_required: false,
      compaction_mode: 'D3',
      compaction_reason: null,
    };
  }

  return {
    previous_state: prev.window_state,
    next_state: {
      window_state: evaluation.nextState,
      cwnd_l3: Math.min(maxL3, prev.cwnd_l3),
      ssthresh_l3: prev.ssthresh_l3,
      stable_turns_under_exit: evaluation.stableTurnsUnderExit,
      last_used_tokens: usedTokens,
    },
    thresholds,
    used_tokens: usedTokens,
    lacuna_free_tokens: lacunaFreeTokens,
    deficit_tokens: 0,
    target_l3_tokens: maxL3,
    action: 'hold',
    checkpoint_renew_required: false,
    compaction_mode: 'D3',
    compaction_reason: null,
  };
}
