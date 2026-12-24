/** What a host can do with an event: data the hook policy decides on, declared by the adapters. */

export type LogicalEvent =
  | 'session.start'
  | 'pre.prompt'
  | 'pre.tool'
  | 'post.tool'
  | 'pre.model'
  | 'compaction';

export type CapabilityClass = 'OBS' | 'INJ' | 'TRF' | 'N/D';
export type ProofType = 'model' | 'host-stub' | 'host-no-model' | 'doc' | 'none';

export interface InjectionLimit {
  readonly maxBytes?: number;
  readonly maxChars?: number;
  readonly maxTokens?: number;
}

export interface EventCapability {
  readonly event: LogicalEvent;
  readonly nativeEvents: readonly string[];
  readonly capability: CapabilityClass;
  readonly blocks: boolean;
  readonly proof: ProofType;
  readonly note: string | null;
}
