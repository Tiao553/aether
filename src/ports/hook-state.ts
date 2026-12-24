/** Additive hook state (dedup, per-session lease, injected delta, pending notes). */
import type { ScopeRef } from '../domain/layers.js';

export interface HookSessionState {
  readonly providersDigest: string | null;
  readonly reinjectPending: boolean;
  readonly compactionMarker: string | null;
  readonly pendingNote: string | null;
}

export interface HookSessionPatch {
  readonly providersDigest?: string | null;
  readonly reinjectPending?: boolean;
  readonly compactionMarker?: string | null;
}

export interface HookStatePort {
  /**
   * Atomically takes a delivery. `duplicate` when it is already done (or done inside `windowMs`),
   * or claimed by another process less than `staleMs` ago.
   */
  claim(
    key: string,
    sessionId: string,
    nowMs: number,
    windowMs: number | null,
    staleMs: number,
  ): 'claimed' | 'duplicate';
  complete(key: string): void;
  release(key: string): void;
  prune(beforeMs: number): void;
  acquireLease(sessionId: string, owner: string, ttlMs: number, nowMs: number): boolean;
  releaseLease(sessionId: string, owner: string): void;
  getSession(sessionId: string): HookSessionState;
  updateSession(sessionId: string, patch: HookSessionPatch): void;
  appendNote(sessionId: string, note: string): void;
  /** Removes exactly the given note text, keeping notes appended meanwhile. */
  consumeNote(sessionId: string, consumed: string): void;
  getInjected(sessionId: string): ReadonlyMap<string, string>;
  setInjected(
    sessionId: string,
    upserts: readonly (readonly [ref: string, digest: string])[],
    removedRefs: readonly string[],
  ): void;
  clearInjected(sessionId: string): void;
  latestCheckpointId(scope: ScopeRef): string | null;
  close(): void;
}
