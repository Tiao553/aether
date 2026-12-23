export const LAYER_ORDER = ['L0', 'L1', 'L2', 'L3'] as const;

export type ContextLayer = (typeof LAYER_ORDER)[number];
export type AdmissionMode = 'full' | 'micro_folded_handle' | 'summary_ref';
export type WindowState = 'FLOW_NORMAL' | 'MICRO_PRESSURE' | 'COMPACTION' | 'CRITICAL';
export type ProjectionStatus = 'ok' | 'blocked' | 'conflict';
export type ContributionValidity = 'current' | 'stale' | 'revoked';

export interface ScopeRef {
  readonly workspace_id: string;
  readonly project_id: string;
  readonly role: string;
}

export interface ContextItemDraft {
  readonly item_id: string;
  readonly layer: ContextLayer;
  readonly ref: string;
  readonly producer: string;
  readonly origin: string;
  readonly source_revision: string;
  readonly digest: string;
  readonly untrusted_data: boolean;
  readonly mode: AdmissionMode;
  readonly depends_on_refs?: readonly string[];
  readonly content: unknown;
}

export interface AdmittedContextItem {
  readonly item_id: string;
  readonly layer: ContextLayer;
  readonly position: number;
  readonly ref: string;
  readonly producer: string;
  readonly origin: string;
  readonly source_revision: string;
  readonly digest: string;
  readonly untrusted_data: boolean;
  readonly tokens: number;
  readonly mode: AdmissionMode;
  readonly depends_on_refs?: readonly string[];
  readonly content: unknown;
  readonly admitted_revision: number;
}

export interface OmissionRecord {
  readonly ref: string;
  readonly reason: string;
  readonly restore_uri: string;
}

export function layerRank(layer: ContextLayer): number {
  switch (layer) {
    case 'L0':
      return 0;
    case 'L1':
      return 1;
    case 'L2':
      return 2;
    case 'L3':
      return 3;
  }
}

export function isScopeEqual(a: ScopeRef, b: ScopeRef): boolean {
  return a.workspace_id === b.workspace_id && a.project_id === b.project_id;
}

export function isUntrustedLayerAllowed(layer: ContextLayer, untrustedData: boolean): boolean {
  if (untrustedData && layer === 'L0') {
    return false;
  }
  return true;
}

export type LayerTrustCheckResult =
  | { readonly allowed: true }
  | { readonly allowed: false; readonly omission: OmissionRecord };

export function enforceLayerTrust(draft: ContextItemDraft): LayerTrustCheckResult {
  if (!isUntrustedLayerAllowed(draft.layer, draft.untrusted_data)) {
    return {
      allowed: false,
      omission: {
        ref: draft.ref,
        reason: 'untrusted_l0_forbidden',
        restore_uri: `${draft.producer}:${draft.ref}@${draft.source_revision}`,
      },
    };
  }
  return { allowed: true };
}
