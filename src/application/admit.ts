import { DomainDecisionError, EXIT_CODES, ProcessError } from '../contracts/exit-codes.js';
import type { ContractValidator } from '../contracts/validator.js';
import { isScopeEqual, type ScopeRef, type WindowState } from '../domain/layers.js';
import { createInitialTcpWindowState } from '../domain/tcp-aimd-window.js';
import {
  InvalidBudgetError,
  computeBudgetLimits,
  type ModelProfile,
} from '../domain/token-budget.js';
import type { ContextProvider } from '../ports/context-provider.js';
import {
  ScopeViolationError,
  type ContextProjectionPayload,
  type SqliteStorePort,
} from '../ports/sqlite-store.js';
import type { TokenCounter } from '../ports/token-counter.js';
import { composeProjection } from './compose.js';
import { discoverContext } from './discover.js';
import type { SessionMutex } from './session-mutex.js';

export interface ContextRequestPayload {
  readonly schema: 'aether.ContextRequest/v1';
  readonly request_id: string;
  readonly session_id: string;
  readonly harness: {
    readonly name: string;
    readonly version: string;
    readonly hook_event: string;
  };
  readonly scope: ScopeRef;
  readonly model_profile: ModelProfile;
  readonly required_refs: readonly string[];
  readonly expected_revision: number;
}

export interface AdmitContextInput {
  readonly request: unknown;
  readonly prevalidatedRequest?: ContextRequestPayload;
  readonly validator: ContractValidator;
  readonly store: SqliteStorePort;
  readonly providers: readonly ContextProvider[];
  readonly tokenCounter: TokenCounter;
  readonly mutex: SessionMutex;
  readonly nowIso?: string;
  readonly allowL3UpToAvailableB?: boolean | undefined;
}

function assertValidProjection(
  validator: ContractValidator,
  projection: ContextProjectionPayload,
): void {
  const check = validator.validate('aether.ContextProjection/v1', projection);
  if (!check.valid) {
    throw new ProcessError(
      EXIT_CODES.OPERATIONAL_FAILURE,
      'OPERATIONAL_FAILURE',
      'Projeção gerada viola o schema aether.ContextProjection/v1.',
      check.errors.map((e) => ({
        instancePath: e.instancePath,
        keyword: e.keyword,
        message: e.message,
      })),
    );
  }
}

export function validateContextRequest(
  validator: ContractValidator,
  rawRequest: unknown,
): ContextRequestPayload {
  const check = validator.validate('aether.ContextRequest/v1', rawRequest);
  if (!check.valid) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      'Payload inválido para o schema aether.ContextRequest/v1.',
      check.errors.map((e) => ({
        instancePath: e.instancePath,
        keyword: e.keyword,
        message: e.message,
      })),
    );
  }

  const req = rawRequest as ContextRequestPayload;
  try {
    computeBudgetLimits(req.model_profile);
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

  return req;
}

function buildConflictProjection(
  requestId: string,
  availableB: number,
  currentRevision: number,
  currentWindowState: WindowState,
  expectedRevision: number,
): ContextProjectionPayload {
  return {
    schema: 'aether.ContextProjection/v1',
    request_id: requestId,
    status: 'conflict',
    revision: currentRevision,
    window_state: currentWindowState,
    budget: {
      available_b: availableB,
      used_tokens: 0,
      lacuna_free_tokens: availableB,
      cache_prefix_intact: true,
    },
    admitted_items: [],
    omissions: [
      {
        ref: `session:rev:${expectedRevision}`,
        reason: 'cas_revision_conflict',
        restore_uri: `session:rev:${currentRevision}`,
      },
    ],
  };
}

export async function admitContext(input: AdmitContextInput): Promise<ContextProjectionPayload> {
  const req = input.prevalidatedRequest ?? validateContextRequest(input.validator, input.request);
  const limits = computeBudgetLimits(req.model_profile);
  const nowIso = input.nowIso ?? new Date().toISOString();

  return input.mutex.runExclusive(req.session_id, async () => {
    let existingSession;
    try {
      existingSession = input.store.getSession(req.session_id);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new ProcessError(
        EXIT_CODES.OPERATIONAL_FAILURE,
        'OPERATIONAL_FAILURE',
        `Falha ao ler sessão no SQLite: ${msg}`,
      );
    }

    // BL-R4-11: uniformiza cross-scope em exit 6 não-vazador (alinhado a window/session).
    if (existingSession && !isScopeEqual(existingSession.scope, req.scope)) {
      throw new ProcessError(
        EXIT_CODES.OPERATIONAL_FAILURE,
        'OPERATIONAL_FAILURE',
        'Sessão não encontrada no escopo autorizado.',
      );
    }

    const currentRevision = existingSession?.revision ?? 0;
    const currentWindowState = existingSession?.window_state ?? 'FLOW_NORMAL';
    if (req.expected_revision !== currentRevision) {
      const conflictProjection = buildConflictProjection(
        req.request_id,
        limits.available_b,
        currentRevision,
        currentWindowState,
        req.expected_revision,
      );
      assertValidProjection(input.validator, conflictProjection);
      throw new DomainDecisionError(
        EXIT_CODES.CAS_REVISION_CONFLICT,
        'CAS_REVISION_CONFLICT',
        `Conflito CAS: expected_revision=${req.expected_revision}, current_revision=${currentRevision}.`,
        conflictProjection as unknown as Record<string, unknown>,
      );
    }

    let existingItems;
    try {
      existingItems = existingSession
        ? input.store.getSessionItems(req.session_id)
        : [];
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new ProcessError(
        EXIT_CODES.OPERATIONAL_FAILURE,
        'OPERATIONAL_FAILURE',
        `Falha ao ler itens da sessão no SQLite: ${msg}`,
      );
    }

    const discovered = await discoverContext({
      scope: req.scope,
      requiredRefs: req.required_refs,
      providers: input.providers,
    });

    const storedWindow = input.store.getWindowState?.(req.session_id);
    const composed = composeProjection({
      requestId: req.request_id,
      currentRevision,
      currentWindowState,
      previousStableTurnsUnderExit: storedWindow?.stable_turns_under_exit ?? 0,
      previousCompactionReason: storedWindow?.compaction_reason ?? null,
      cwndL3: storedWindow?.cwnd_l3,
      allowL3UpToAvailableB: input.allowL3UpToAvailableB,
      modelProfile: req.model_profile,
      requiredRefs: req.required_refs,
      existingItems,
      candidateDrafts: discovered.drafts,
      candidates: discovered.candidates,
      initialOmissions: discovered.omissions,
      tokenCounter: input.tokenCounter,
    });

    if (composed.kind === 'blocked') {
      assertValidProjection(input.validator, composed.projection);
      throw new DomainDecisionError(
        EXIT_CODES.BLOCKED_REQUIRED_CONTEXT,
        'BLOCKED_REQUIRED_CONTEXT',
        composed.message,
        composed.projection as unknown as Record<string, unknown>,
      );
    }

    assertValidProjection(input.validator, composed.projection);

    const initialTcp = createInitialTcpWindowState(req.model_profile);
    const storedWindowState = {
      session_id: req.session_id,
      cwnd_l3: storedWindow?.cwnd_l3 ?? initialTcp.cwnd_l3,
      ssthresh_l3: storedWindow?.ssthresh_l3 ?? initialTcp.ssthresh_l3,
      stable_turns_under_exit: composed.stateEval.stableTurnsUnderExit,
      last_used_tokens: composed.projection.budget.used_tokens,
      lacuna_ratio: req.model_profile.lacuna_ratio,
      checkpoint_renew_required: composed.stateEval.checkpointRenewRequired,
      compaction_mode: 'D3' as const,
      compaction_reason: composed.stateEval.compactionReason,
      available_b: limits.available_b,
    };

    let commitResult;
    try {
      commitResult = input.store.commitAdmission({
        session_id: req.session_id,
        request_id: req.request_id,
        scope: req.scope,
        expectedRevision: req.expected_revision,
        newItems: composed.newItems,
        ...(composed.deletedItemIds.length > 0 ? { deletedItemIds: composed.deletedItemIds } : {}),
        ...(composed.updatedItems.length > 0 ? { updatedItems: composed.updatedItems } : {}),
        ...(composed.repackedPositions.length > 0
          ? { repackedPositions: composed.repackedPositions }
          : {}),
        prefixDigest: composed.prefixDigest,
        projection: composed.projection,
        storedWindowState,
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
        `Falha ao persistir admissão no SQLite: ${msg}`,
      );
    }

    if (commitResult.kind === 'conflict') {
      const conflictProjection = buildConflictProjection(
        req.request_id,
        limits.available_b,
        commitResult.currentRevision,
        commitResult.currentWindowState,
        req.expected_revision,
      );
      assertValidProjection(input.validator, conflictProjection);
      throw new DomainDecisionError(
        EXIT_CODES.CAS_REVISION_CONFLICT,
        'CAS_REVISION_CONFLICT',
        `Conflito CAS no commit: expected_revision=${req.expected_revision}, current_revision=${commitResult.currentRevision}.`,
        conflictProjection as unknown as Record<string, unknown>,
      );
    }

    return composed.projection;
  });
}
