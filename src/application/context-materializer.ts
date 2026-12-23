import { createHash } from 'node:crypto';
import { EXIT_CODES, ProcessError } from '../contracts/exit-codes.js';
import type { ContractValidator } from '../contracts/validator.js';
import { canonicalJson, compareCodeUnits } from '../domain/prefix-stability.js';
import type {
  ContextMaterializer,
  MaterializedContextPayload,
  MaterializedDriftCause,
  MaterializedMessageDescriptor,
  MaterializeMessageInput,
  MaterializeRequest,
} from '../ports/context-materializer.js';

function sha256Digest(canonicalText: string): string {
  return `sha256:${createHash('sha256').update(canonicalText, 'utf8').digest('hex')}`;
}

function isPrefixMessage(msg: MaterializedMessageDescriptor): boolean {
  return msg.layer === 'system' || msg.layer === 'L0' || msg.layer === 'L1';
}

function buildMessageDescriptor(input: MaterializeMessageInput): MaterializedMessageDescriptor {
  return {
    role: input.role,
    content_digest: sha256Digest(canonicalJson(input.content)),
    ...(input.layer !== undefined ? { layer: input.layer } : {}),
    ...(input.ref !== undefined ? { ref: input.ref } : {}),
    ...(input.source_revision !== undefined ? { source_revision: input.source_revision } : {}),
    ...(input.tool_use_id !== undefined ? { tool_use_id: input.tool_use_id } : {}),
    ...(input.tool_kind !== undefined ? { tool_kind: input.tool_kind } : {}),
    untrusted_data: input.untrusted_data,
  };
}

function extractMessageOrderSignature(
  messages: readonly MaterializedMessageDescriptor[],
): readonly string[] {
  return messages.map(
    (m) =>
      `${m.role}|${m.layer ?? ''}|${m.ref ?? ''}|${m.tool_kind ?? ''}|${m.tool_use_id ?? ''}|${m.content_digest}`,
  );
}

function detectToolPairIntegrityViolation(
  messages: readonly MaterializedMessageDescriptor[],
): boolean {
  const seenToolUseIds = new Set<string>();
  const resolvedToolUseIds = new Set<string>();

  for (const msg of messages) {
    if (!msg.tool_kind) continue;
    if (!msg.tool_use_id || msg.tool_use_id.trim().length === 0) {
      return true;
    }
    if (msg.tool_kind === 'tool_use') {
      seenToolUseIds.add(msg.tool_use_id);
      continue;
    }
    // tool_result sem tool_use correspondente anterior é órfão
    if (!seenToolUseIds.has(msg.tool_use_id)) {
      return true;
    }
    resolvedToolUseIds.add(msg.tool_use_id);
  }

  // Qualquer tool_use sem tool_result correspondente viola a cadeia
  for (const id of seenToolUseIds) {
    if (!resolvedToolUseIds.has(id)) {
      return true;
    }
  }
  return false;
}

function hasPrefixReordering(
  previousMessages: readonly MaterializedMessageDescriptor[],
  currentMessages: readonly MaterializedMessageDescriptor[],
): boolean {
  const prevPrefix = previousMessages.filter(isPrefixMessage);
  const currPrefix = currentMessages.filter(isPrefixMessage);
  if (prevPrefix.length !== currPrefix.length) {
    return false;
  }

  const prevKeys = prevPrefix.map(
    (m) => `${m.role}|${m.layer ?? ''}|${m.ref ?? ''}|${m.content_digest}`,
  );
  const currKeys = currPrefix.map(
    (m) => `${m.role}|${m.layer ?? ''}|${m.ref ?? ''}|${m.content_digest}`,
  );

  let identicalSequence = true;
  for (let i = 0; i < prevKeys.length; i += 1) {
    if (prevKeys[i] !== currKeys[i]) {
      identicalSequence = false;
      break;
    }
  }
  if (identicalSequence) return false;

  const sortedPrev = [...prevKeys].sort(compareCodeUnits);
  const sortedCurr = [...currKeys].sort(compareCodeUnits);
  for (let i = 0; i < sortedPrev.length; i += 1) {
    if (sortedPrev[i] !== sortedCurr[i]) {
      return false;
    }
  }
  return true;
}

export function buildMaterializedContext(
  request: MaterializeRequest,
  simulated: boolean,
): MaterializedContextPayload {
  const messages = request.messages.map(buildMessageDescriptor);
  const prefixMessages = messages.filter(isPrefixMessage);
  const tailMessages = messages.filter((m) => !isPrefixMessage(m));

  const systemInstructionsDigest = sha256Digest(canonicalJson(request.systemInstructions));
  const toolSchemasDigest = sha256Digest(canonicalJson(request.toolSchemas));
  const messageOrderDigest = sha256Digest(canonicalJson(extractMessageOrderSignature(messages)));
  const tailMessagesDigest = sha256Digest(canonicalJson(tailMessages));

  const materializedPrefixDigest = sha256Digest(
    canonicalJson({
      model_id: request.modelId,
      stable_prefix_messages: prefixMessages.map((m) => ({
        content_digest: m.content_digest,
        layer: m.layer ?? null,
        ref: m.ref ?? null,
        role: m.role,
        source_revision: m.source_revision ?? null,
        tool_kind: m.tool_kind ?? null,
        tool_use_id: m.tool_use_id ?? null,
        untrusted_data: m.untrusted_data,
      })),
      system_instructions_digest: systemInstructionsDigest,
      tool_schemas_digest: toolSchemasDigest,
    }),
  );

  const fullPayloadDigest = sha256Digest(
    canonicalJson({
      materialized_prefix_digest: materializedPrefixDigest,
      message_order_digest: messageOrderDigest,
      tail_messages_digest: tailMessagesDigest,
    }),
  );

  const driftCauses = new Set<MaterializedDriftCause>();
  const toolPairViolation = detectToolPairIntegrityViolation(messages);
  if (toolPairViolation) {
    driftCauses.add('tool_pair_integrity_violation');
  }

  if (request.hostCompacted === true) {
    driftCauses.add('host_compaction_drift');
  }

  const prev = request.previous;
  let internalPrefixIntact = request.internalPrefixIntact;
  let materializedPrefixIntact = true;

  if (prev) {
    if (prev.internal_prefix_digest !== request.internalPrefixDigest) {
      internalPrefixIntact = false;
      driftCauses.add('l0_l1_revision_update');
    } else if (!request.internalPrefixIntact) {
      driftCauses.add('l0_l1_revision_update');
    }

    if (prev.model_id !== request.modelId) {
      driftCauses.add('model_switched');
    }
    if (prev.system_instructions_digest !== systemInstructionsDigest) {
      driftCauses.add('dynamic_system_instructions');
    }
    if (prev.tool_schemas_digest !== toolSchemasDigest) {
      driftCauses.add('tool_schema_changed');
    }
    if (hasPrefixReordering(prev.messages, messages)) {
      driftCauses.add('message_reordered');
    }

    materializedPrefixIntact =
      prev.materialized_prefix_digest === materializedPrefixDigest &&
      !driftCauses.has('host_compaction_drift') &&
      !driftCauses.has('tool_pair_integrity_violation');
  } else {
    materializedPrefixIntact =
      internalPrefixIntact &&
      !driftCauses.has('host_compaction_drift') &&
      !driftCauses.has('tool_pair_integrity_violation');
  }

  if (request.prefixRenewalReason) {
    driftCauses.add('prefix_renewed_material_change');
    if (prev && prev.internal_prefix_digest !== request.internalPrefixDigest) {
      materializedPrefixIntact = false;
    }
  }

  const orderedDriftCauses = [...driftCauses].sort(compareCodeUnits);

  return {
    schema: 'aether.MaterializedContext/v1',
    materialization_id: request.materializationId,
    session_id: request.sessionId,
    request_id: request.requestId,
    projection_revision: request.projectionRevision,
    model_id: request.modelId,
    system_instructions_digest: systemInstructionsDigest,
    tool_schemas_digest: toolSchemasDigest,
    message_order_digest: messageOrderDigest,
    internal_prefix_digest: request.internalPrefixDigest,
    materialized_prefix_digest: materializedPrefixDigest,
    tail_messages_digest: tailMessagesDigest,
    full_payload_digest: fullPayloadDigest,
    internal_prefix_intact: internalPrefixIntact,
    materialized_prefix_intact: materializedPrefixIntact,
    prefix_renewal_reason: request.prefixRenewalReason ?? null,
    drift_causes: orderedDriftCauses,
    provider_cache_effectiveness: {
      cache_read: 'UNKNOWN',
      cache_write: 'UNKNOWN',
    },
    messages,
    simulated,
  };
}

export interface MaterializeContextOptions {
  readonly materializer: ContextMaterializer;
  readonly validator?: ContractValidator | undefined;
}

export function materializeAndValidateContext(
  request: MaterializeRequest,
  options: MaterializeContextOptions,
): MaterializedContextPayload {
  const payload = options.materializer.materialize(request);
  if (
    payload.provider_cache_effectiveness.cache_read !== 'UNKNOWN' ||
    payload.provider_cache_effectiveness.cache_write !== 'UNKNOWN'
  ) {
    throw new ProcessError(
      EXIT_CODES.OPERATIONAL_FAILURE,
      'OPERATIONAL_FAILURE',
      'Materializador violou contrato D3: provider_cache_effectiveness deve permanecer UNKNOWN em R4.1.',
    );
  }
  if (options.validator) {
    const check = options.validator.validate('aether.MaterializedContext/v1', payload);
    if (!check.valid) {
      throw new ProcessError(
        EXIT_CODES.OPERATIONAL_FAILURE,
        'OPERATIONAL_FAILURE',
        'Saída de materialização viola aether.MaterializedContext/v1.',
        check.errors.map((e) => ({
          instancePath: e.instancePath,
          keyword: e.keyword,
          message: e.message,
        })),
      );
    }
  }
  return payload;
}

export function validateToolPairChain(
  messages: readonly MaterializedMessageDescriptor[],
): { readonly intact: boolean; readonly violation: MaterializedDriftCause | null } {
  const violated = detectToolPairIntegrityViolation(messages);
  return {
    intact: !violated,
    violation: violated ? 'tool_pair_integrity_violation' : null,
  };
}
