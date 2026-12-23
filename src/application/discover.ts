import { EXIT_CODES, ProcessError } from '../contracts/exit-codes.js';
import {
  enforceLayerTrust,
  isScopeEqual,
  type ContextItemDraft,
  type OmissionRecord,
  type ScopeRef,
} from '../domain/layers.js';
import type { ReconciliationCandidate } from '../domain/reconciliation.js';
import {
  ProviderUnavailableError,
  type ContextProvider,
} from '../ports/context-provider.js';

export interface DiscoverContextInput {
  readonly scope: ScopeRef;
  readonly requiredRefs: readonly string[];
  readonly providers: readonly ContextProvider[];
}

export interface DiscoverContextOutput {
  readonly drafts: readonly ContextItemDraft[];
  readonly candidates: readonly ReconciliationCandidate[];
  readonly revokedRefs: readonly string[];
  readonly omissions: readonly OmissionRecord[];
}

function isProviderRequiredForRefs(
  provider: ContextProvider,
  requiredRefs: readonly string[],
): boolean {
  if (provider.required) return true;
  return requiredRefs.some((ref) =>
    provider.refPrefixes.some((prefix) => ref.startsWith(prefix)),
  );
}

export async function discoverContext(input: DiscoverContextInput): Promise<DiscoverContextOutput> {
  const drafts: ContextItemDraft[] = [];
  const candidates: ReconciliationCandidate[] = [];
  const revokedRefs: string[] = [];
  const omissions: OmissionRecord[] = [];
  const requiredSet = new Set(input.requiredRefs);

  for (const provider of input.providers) {
    let result;
    try {
      result = await provider.discover({
        scope: input.scope,
        required_refs: input.requiredRefs,
      });
    } catch (err: unknown) {
      if (err instanceof ProviderUnavailableError) {
        const mustBlock =
          err.required || isProviderRequiredForRefs(provider, input.requiredRefs);
        if (mustBlock) {
          throw new ProcessError(
            EXIT_CODES.PROVIDER_UNAVAILABLE,
            'PROVIDER_UNAVAILABLE',
            `Provider obrigatório indisponível (${err.providerName}): ${err.message}`,
            [{ provider: err.providerName }],
          );
        }
        omissions.push({
          ref: `provider:${err.providerName}`,
          reason: 'provider_unavailable',
          restore_uri: `provider:${err.providerName}`,
        });
        continue;
      }
      throw err;
    }

    omissions.push(...result.omissions);

    for (const artifact of result.artifacts) {
      if (!isScopeEqual(artifact.scope, input.scope)) {
        if (requiredSet.has(artifact.ref)) {
          omissions.push({
            ref: artifact.ref,
            reason: 'scope_mismatch',
            restore_uri: 'scope:isolated',
          });
        }
        continue;
      }

      const draft: ContextItemDraft = {
        item_id: artifact.item_id,
        layer: artifact.layer,
        ref: artifact.ref,
        producer: artifact.producer,
        origin: artifact.origin,
        source_revision: artifact.source_revision,
        digest: artifact.digest,
        untrusted_data: artifact.untrusted_data,
        mode: 'full',
        ...(artifact.depends_on_refs !== undefined && artifact.depends_on_refs.length > 0
          ? { depends_on_refs: artifact.depends_on_refs }
          : {}),
        content: artifact.content,
      };

      if (artifact.validity === 'revoked') {
        revokedRefs.push(artifact.ref);
        candidates.push({ draft, validity: 'revoked' });
        continue;
      }

      const trustCheck = enforceLayerTrust(draft);
      if (!trustCheck.allowed) {
        omissions.push(trustCheck.omission);
        continue;
      }

      drafts.push(draft);
      candidates.push({ draft, validity: artifact.validity ?? 'current' });
    }
  }

  return { drafts, candidates, revokedRefs, omissions };
}
