import { randomUUID } from 'node:crypto';
import { DomainDecisionError, EXIT_CODES, ProcessError } from '../contracts/exit-codes.js';
import { isExactScopeEqual } from '../domain/authorization.js';
import type {
  AdmittedContextItem,
  OmissionRecord,
  ScopeRef,
  WindowState,
} from '../domain/layers.js';
import { computeLacunaThresholds } from '../domain/lacuna-policy.js';
import { computePrefixDigest } from '../domain/prefix-stability.js';
import type { CompactionReason } from '../domain/state-machine.js';
import {
  DEFAULT_TCP_WINDOW_CONFIG,
  createInitialTcpWindowState,
  tcpWindowStep,
  type TcpWindowAction,
  type TcpWindowConfig,
  type TcpWindowState,
} from '../domain/tcp-aimd-window.js';
import {
  InvalidBudgetError,
  computeBudgetLimits,
  computeLacunaFreeTokens,
  type ModelProfile,
} from '../domain/token-budget.js';
import type { BlobStorePort } from '../ports/blob-store.js';
import type {
  CompactionPlan,
  CompactionPlanInput,
  CompactionStrategy,
} from '../ports/compaction-strategy.js';
import type { OutputFilter } from '../ports/output-filter.js';
import {
  ScopeViolationError,
  type ContextProjectionPayload,
  type SqliteStorePort,
} from '../ports/sqlite-store.js';
import type { TokenCounter } from '../ports/token-counter.js';
import { runMicroFold } from './micro-fold.js';
import type { SessionMutex } from './session-mutex.js';

export class DeterministicD3CompactionStrategy implements CompactionStrategy {
  readonly mode = 'D3' as const;

  plan(input: CompactionPlanInput): CompactionPlan {
    return {
      mode: 'D3',
      action: 'checkpoint_and_renew',
      checkpoint_renew_required: true,
      reason: input.reason,
      preserves_prefix_digest: true,
    };
  }
}

export interface WindowBudgetSnapshot {
  readonly available_b: number;
  readonly lacuna_target: number;
  readonly soft_ceiling: number;
  readonly exit_ceiling: number;
  readonly compaction_prefix_limit: number;
  readonly used_tokens: number;
  readonly lacuna_free_tokens: number;
  readonly l0_tokens: number;
  readonly l1_tokens: number;
  readonly l2_tokens: number;
  readonly l3_tokens: number;
  readonly l0_l1_ratio: number;
}

export interface WindowInspectReport {
  readonly schema: 'aether.WindowInspectReport/v1';
  readonly session_id: string;
  readonly scope: ScopeRef;
  readonly revision: number;
  readonly window_state: WindowState;
  readonly budget: WindowBudgetSnapshot;
  readonly cwnd_l3: number;
  readonly ssthresh_l3: number;
  readonly stable_turns_under_exit: number;
  readonly checkpoint_renew_required: boolean;
  readonly compaction_mode: 'D3';
  readonly compaction_reason: CompactionReason | null;
  readonly prefix_digest: string;
  readonly cache_prefix_intact: boolean;
}

export interface WindowMaintainReport {
  readonly schema: 'aether.WindowMaintainReport/v1';
  readonly status: 'ok' | 'blocked' | 'conflict';
  readonly session_id: string;
  readonly scope: ScopeRef;
  readonly revision: number;
  readonly previous_window_state: WindowState;
  readonly window_state: WindowState;
  readonly action: TcpWindowAction | 'cas_revision_conflict';
  readonly checkpoint_renew_required: boolean;
  readonly compaction_mode: 'D3';
  readonly compaction_reason: CompactionReason | null;
  readonly budget: WindowBudgetSnapshot;
  readonly folded_items: readonly {
    readonly item_id: string;
    readonly tokens: number;
    readonly mode: 'micro_folded_handle';
  }[];
  readonly omissions: readonly OmissionRecord[];
  readonly prefix_digest: string;
  readonly cache_prefix_intact: boolean;
  readonly transform_lineage: 'D3_TCP_MICRO_FOLD' | null;
}

export interface WindowInspectInput {
  readonly sessionId: string;
  readonly scope: ScopeRef;
  readonly modelProfile: ModelProfile;
  readonly store: SqliteStorePort;
  readonly safeBoundary?: boolean | undefined;
  readonly config?: TcpWindowConfig | undefined;
}

export interface WindowMaintainInput {
  readonly sessionId: string;
  readonly scope: ScopeRef;
  readonly modelProfile: ModelProfile;
  readonly expectedRevision: number;
  readonly outputFilter: OutputFilter;
  readonly safeBoundary: boolean;
  readonly store: SqliteStorePort;
  readonly blobStore: BlobStorePort;
  readonly tokenCounter: TokenCounter;
  readonly mutex: SessionMutex;
  readonly compactionStrategy?: CompactionStrategy | undefined;
  readonly scoreItem?: ((item: AdmittedContextItem) => number) | undefined;
  readonly config?: TcpWindowConfig | undefined;
  readonly nowIso?: string | undefined;
}

function assertValidProfile(profile: ModelProfile): void {
  try {
    computeBudgetLimits(profile);
  } catch (err: unknown) {
    if (err instanceof InvalidBudgetError) {
      throw new ProcessError(
        EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
        'INVALID_SCHEMA_OR_ARGS',
        err.message,
      );
    }
    throw err;
  }
}

function computeBudgetSnapshot(
  profile: ModelProfile,
  items: readonly { readonly layer: string; readonly tokens: number }[],
  config: TcpWindowConfig,
): WindowBudgetSnapshot {
  const thresholds = computeLacunaThresholds(profile, config.hysteresis_ratio);
  let l0 = 0;
  let l1 = 0;
  let l2 = 0;
  let l3 = 0;
  for (const item of items) {
    if (item.layer === 'L0') l0 += item.tokens;
    else if (item.layer === 'L1') l1 += item.tokens;
    else if (item.layer === 'L2') l2 += item.tokens;
    else l3 += item.tokens;
  }
  const usedTokens = l0 + l1 + l2 + l3;
  const ratio =
    thresholds.available_b > 0
      ? Number(((l0 + l1) / thresholds.available_b).toFixed(6))
      : 0;
  return {
    available_b: thresholds.available_b,
    lacuna_target: thresholds.lacuna_target,
    soft_ceiling: thresholds.soft_ceiling,
    exit_ceiling: thresholds.exit_ceiling,
    compaction_prefix_limit: thresholds.compaction_prefix_limit,
    used_tokens: usedTokens,
    lacuna_free_tokens: computeLacunaFreeTokens(thresholds.available_b, usedTokens),
    l0_tokens: l0,
    l1_tokens: l1,
    l2_tokens: l2,
    l3_tokens: l3,
    l0_l1_ratio: ratio,
  };
}

function loadPreviousTcpState(
  store: SqliteStorePort,
  sessionId: string,
  sessionWindowState: WindowState,
  profile: ModelProfile,
): TcpWindowState {
  const stored = store.getWindowState?.(sessionId);
  if (!stored) {
    const initial = createInitialTcpWindowState(profile);
    return { ...initial, window_state: sessionWindowState };
  }
  return {
    window_state: sessionWindowState,
    cwnd_l3: stored.cwnd_l3,
    ssthresh_l3: stored.ssthresh_l3,
    stable_turns_under_exit: stored.stable_turns_under_exit,
    last_used_tokens: stored.last_used_tokens,
  };
}

export function inspectWindow(input: WindowInspectInput): WindowInspectReport {
  assertValidProfile(input.modelProfile);
  const config = input.config ?? DEFAULT_TCP_WINDOW_CONFIG;

  const session = input.store.getSession(input.sessionId);
  // BL-R2-09 & BL-R4-06: lookup não-vazador com escopo exato (workspace_id + project_id + role).
  if (!session || !isExactScopeEqual(session.scope, input.scope)) {
    throw new ProcessError(
      EXIT_CODES.OPERATIONAL_FAILURE,
      'OPERATIONAL_FAILURE',
      'Sessão não encontrada no escopo autorizado.',
    );
  }

  const items = input.store.getSessionItems(input.sessionId);
  const budget = computeBudgetSnapshot(input.modelProfile, items, config);
  const prevState = loadPreviousTcpState(
    input.store,
    input.sessionId,
    session.window_state,
    input.modelProfile,
  );
  const storedWindow = input.store.getWindowState?.(input.sessionId);
  const step = tcpWindowStep(
    input.modelProfile,
    prevState,
    {
      l0_tokens: budget.l0_tokens,
      l1_tokens: budget.l1_tokens,
      l2_tokens: budget.l2_tokens,
      l3_tokens: budget.l3_tokens,
      safe_boundary: input.safeBoundary ?? false,
      l3_exhausted: !items.some((item) => item.layer === 'L3'),
      previous_compaction_reason: storedWindow?.compaction_reason ?? null,
    },
    config,
  );

  const prefixDigest = computePrefixDigest(items);

  return {
    schema: 'aether.WindowInspectReport/v1',
    session_id: session.session_id,
    scope: session.scope,
    revision: session.revision,
    window_state: step.next_state.window_state,
    budget,
    cwnd_l3: prevState.cwnd_l3,
    ssthresh_l3: prevState.ssthresh_l3,
    stable_turns_under_exit: prevState.stable_turns_under_exit,
    checkpoint_renew_required:
      step.checkpoint_renew_required || (storedWindow?.checkpoint_renew_required ?? false),
    compaction_mode: 'D3',
    compaction_reason: step.compaction_reason ?? storedWindow?.compaction_reason ?? null,
    prefix_digest: prefixDigest,
    cache_prefix_intact: session.prefix_digest === prefixDigest,
  };
}

export async function maintainWindow(input: WindowMaintainInput): Promise<WindowMaintainReport> {
  assertValidProfile(input.modelProfile);
  const config = input.config ?? DEFAULT_TCP_WINDOW_CONFIG;
  const strategy = input.compactionStrategy ?? new DeterministicD3CompactionStrategy();
  const nowIso = input.nowIso ?? new Date().toISOString();

  return input.mutex.runExclusive(input.sessionId, async () => {
    const session = input.store.getSession(input.sessionId);
    // BL-R2-09 & BL-R4-06: lookup não-vazador com escopo exato (workspace_id + project_id + role).
    if (!session || !isExactScopeEqual(session.scope, input.scope)) {
      throw new ProcessError(
        EXIT_CODES.OPERATIONAL_FAILURE,
        'OPERATIONAL_FAILURE',
        'Sessão não encontrada no escopo autorizado.',
      );
    }

    const items = input.store.getSessionItems(input.sessionId);
    const currentBudget = computeBudgetSnapshot(input.modelProfile, items, config);
    const currentPrefixDigest = computePrefixDigest(items);

    if (session.revision !== input.expectedRevision) {
      const conflictReport: WindowMaintainReport = {
        schema: 'aether.WindowMaintainReport/v1',
        status: 'conflict',
        session_id: session.session_id,
        scope: session.scope,
        revision: session.revision,
        previous_window_state: session.window_state,
        window_state: session.window_state,
        action: 'cas_revision_conflict',
        checkpoint_renew_required: false,
        compaction_mode: 'D3',
        compaction_reason: null,
        budget: currentBudget,
        folded_items: [],
        omissions: [
          {
            ref: `session:rev:${input.expectedRevision}`,
            reason: 'cas_revision_conflict',
            restore_uri: `session:rev:${session.revision}`,
          },
        ],
        prefix_digest: currentPrefixDigest,
        cache_prefix_intact: true,
        transform_lineage: null,
      };
      throw new DomainDecisionError(
        EXIT_CODES.CAS_REVISION_CONFLICT,
        'CAS_REVISION_CONFLICT',
        `Conflito CAS em window maintain: expected_revision=${input.expectedRevision}, current_revision=${session.revision}.`,
        conflictReport as unknown as Record<string, unknown>,
      );
    }

    const storedWindow = input.store.getWindowState?.(input.sessionId);
    const previousState = loadPreviousTcpState(
      input.store,
      input.sessionId,
      session.window_state,
      input.modelProfile,
    );
    const folded = runMicroFold({
      sessionId: input.sessionId,
      scope: input.scope,
      items,
      modelProfile: input.modelProfile,
      previousWindowState: previousState,
      previousCompactionReason: storedWindow?.compaction_reason ?? null,
      safeBoundary: input.safeBoundary,
      blobStore: input.blobStore,
      outputFilter: input.outputFilter,
      tokenCounter: input.tokenCounter,
      ...(input.scoreItem ? { scoreItem: input.scoreItem } : {}),
      config,
      nowIso,
    });

    const finalBudget = computeBudgetSnapshot(input.modelProfile, folded.nextItems, config);

    if (folded.stepResult.next_state.window_state === 'CRITICAL') {
      const blockedReport: WindowMaintainReport = {
        schema: 'aether.WindowMaintainReport/v1',
        status: 'blocked',
        session_id: session.session_id,
        scope: session.scope,
        revision: session.revision,
        previous_window_state: session.window_state,
        window_state: 'CRITICAL',
        action: 'critical_blocked',
        checkpoint_renew_required: false,
        compaction_mode: 'D3',
        compaction_reason: null,
        budget: finalBudget,
        folded_items: [],
        omissions: [
          {
            ref: 'layer:L0',
            reason: 'l0_budget_overflow',
            restore_uri: `session:${session.session_id}@${session.revision}`,
          },
        ],
        prefix_digest: folded.prefixDigest,
        cache_prefix_intact: folded.cachePrefixIntact,
        transform_lineage: null,
      };
      throw new DomainDecisionError(
        EXIT_CODES.BLOCKED_REQUIRED_CONTEXT,
        'BLOCKED_REQUIRED_CONTEXT',
        `Estado CRITICAL: L0 (${finalBudget.l0_tokens} tokens) excede available_b (${finalBudget.available_b} tokens).`,
        blockedReport as unknown as Record<string, unknown>,
      );
    }

    let checkpointRenewRequired = folded.stepResult.checkpoint_renew_required;
    const compactionReason = folded.stepResult.compaction_reason;
    if (folded.stepResult.next_state.window_state === 'COMPACTION' && compactionReason !== null) {
      const plan = strategy.plan({
        session_id: session.session_id,
        revision: session.revision,
        reason: compactionReason,
        available_b: finalBudget.available_b,
        soft_ceiling: finalBudget.soft_ceiling,
        used_tokens: finalBudget.used_tokens,
        l0_tokens: finalBudget.l0_tokens,
        l1_tokens: finalBudget.l1_tokens,
        prefix_digest: folded.prefixDigest,
      });
      checkpointRenewRequired = plan.checkpoint_renew_required;
    }

    const nextRevision = session.revision + 1;
    const projectionPayload: ContextProjectionPayload = {
      schema: 'aether.ContextProjection/v1',
      request_id: `win-mt-${randomUUID()}`,
      status: 'ok',
      revision: nextRevision,
      window_state: folded.stepResult.next_state.window_state,
      budget: {
        available_b: finalBudget.available_b,
        used_tokens: finalBudget.used_tokens,
        lacuna_free_tokens: finalBudget.lacuna_free_tokens,
        cache_prefix_intact: folded.cachePrefixIntact,
      },
      admitted_items: folded.nextItems.map((item) => ({
        item_id: item.item_id,
        layer: item.layer,
        ref: item.ref,
        tokens: item.tokens,
        mode: item.mode,
      })),
      omissions: folded.omissions,
    };

    if (!input.store.commitWindowMaintain) {
      throw new ProcessError(
        EXIT_CODES.OPERATIONAL_FAILURE,
        'OPERATIONAL_FAILURE',
        'SqliteStorePort não implementa commitWindowMaintain.',
      );
    }

    let commitResult;
    try {
      commitResult = input.store.commitWindowMaintain({
        session_id: input.sessionId,
        request_id: projectionPayload.request_id,
        scope: input.scope,
        expectedRevision: input.expectedRevision,
        windowState: folded.stepResult.next_state.window_state,
        storedWindowState: {
          session_id: input.sessionId,
          cwnd_l3: folded.stepResult.next_state.cwnd_l3,
          ssthresh_l3: folded.stepResult.next_state.ssthresh_l3,
          stable_turns_under_exit: folded.stepResult.next_state.stable_turns_under_exit,
          last_used_tokens: folded.stepResult.next_state.last_used_tokens,
          lacuna_ratio: input.modelProfile.lacuna_ratio,
          checkpoint_renew_required: checkpointRenewRequired,
          compaction_mode: 'D3',
          compaction_reason: compactionReason,
          available_b: finalBudget.available_b,
        },
        foldedL3Items: folded.foldedUpdates,
        evictedL3ItemIds: folded.evictedL3ItemIds,
        artifactRecords: folded.artifactRecords,
        prefixDigest: folded.prefixDigest,
        projection: projectionPayload,
        nowIso,
      });
    } catch (err: unknown) {
      if (err instanceof ScopeViolationError) {
        throw new ProcessError(
          EXIT_CODES.OPERATIONAL_FAILURE,
          'OPERATIONAL_FAILURE',
          'Sessão não encontrada no escopo autorizado.',
        );
      }
      const msg = err instanceof Error ? err.message : String(err);
      throw new ProcessError(
        EXIT_CODES.OPERATIONAL_FAILURE,
        'OPERATIONAL_FAILURE',
        `Falha ao persistir window maintain no SQLite: ${msg}`,
      );
    }

    if (commitResult.kind === 'conflict') {
      const conflictReport: WindowMaintainReport = {
        schema: 'aether.WindowMaintainReport/v1',
        status: 'conflict',
        session_id: session.session_id,
        scope: session.scope,
        revision: commitResult.currentRevision,
        previous_window_state: commitResult.currentWindowState,
        window_state: commitResult.currentWindowState,
        action: 'cas_revision_conflict',
        checkpoint_renew_required: false,
        compaction_mode: 'D3',
        compaction_reason: null,
        budget: currentBudget,
        folded_items: [],
        omissions: [
          {
            ref: `session:rev:${input.expectedRevision}`,
            reason: 'cas_revision_conflict',
            restore_uri: `session:rev:${commitResult.currentRevision}`,
          },
        ],
        prefix_digest: currentPrefixDigest,
        cache_prefix_intact: true,
        transform_lineage: null,
      };
      throw new DomainDecisionError(
        EXIT_CODES.CAS_REVISION_CONFLICT,
        'CAS_REVISION_CONFLICT',
        `Conflito CAS no commit de window maintain: expected_revision=${input.expectedRevision}, current_revision=${commitResult.currentRevision}.`,
        conflictReport as unknown as Record<string, unknown>,
      );
    }

    return {
      schema: 'aether.WindowMaintainReport/v1',
      status: 'ok',
      session_id: session.session_id,
      scope: session.scope,
      revision: commitResult.revision,
      previous_window_state: session.window_state,
      window_state: folded.stepResult.next_state.window_state,
      action: folded.stepResult.action,
      checkpoint_renew_required: checkpointRenewRequired,
      compaction_mode: 'D3',
      compaction_reason: compactionReason,
      budget: finalBudget,
      folded_items: folded.foldedUpdates.map((item) => ({
        item_id: item.item_id,
        tokens: item.tokens,
        mode: item.mode,
      })),
      omissions: folded.omissions,
      prefix_digest: folded.prefixDigest,
      cache_prefix_intact: folded.cachePrefixIntact,
      transform_lineage: folded.transformLineage,
    };
  });
}
