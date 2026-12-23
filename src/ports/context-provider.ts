import type {
  ContextLayer,
  ContributionValidity,
  OmissionRecord,
  ScopeRef,
} from '../domain/layers.js';

export interface ProviderQuery {
  readonly scope: ScopeRef;
  readonly required_refs: readonly string[];
}

export interface ProviderArtifact {
  readonly item_id: string;
  readonly ref: string;
  readonly layer: ContextLayer;
  readonly producer: string;
  readonly origin: string;
  readonly source_revision: string;
  readonly digest: string;
  readonly scope: ScopeRef;
  readonly untrusted_data: boolean;
  readonly validity?: ContributionValidity;
  readonly depends_on_refs?: readonly string[];
  readonly content: unknown;
}

export interface ProviderDiscoveryResult {
  readonly artifacts: readonly ProviderArtifact[];
  readonly omissions: readonly OmissionRecord[];
}

export class ProviderUnavailableError extends Error {
  readonly providerName: string;
  readonly required: boolean;

  constructor(providerName: string, required: boolean, message: string) {
    super(message);
    this.name = 'ProviderUnavailableError';
    this.providerName = providerName;
    this.required = required;
  }
}

export interface ContextProvider {
  readonly name: string;
  readonly required: boolean;
  readonly refPrefixes: readonly string[];
  discover(query: ProviderQuery): Promise<ProviderDiscoveryResult>;
}
