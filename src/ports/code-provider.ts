import type { ScopeRef } from '../domain/layers.js';
import type { ChunkDescriptor } from '../domain/structural-chunker.js';

export type CodeExtractionMode = 'treesitter_wasm' | 'structural_fallback' | 'line_range';

export interface CodeResolveQuery {
  readonly scope: ScopeRef;
  readonly timeoutMs: number;
  readonly expectedRevision?: string | undefined;
  readonly maxTokens?: number | undefined;
}

export interface CodeSliceResult {
  readonly uri: string;
  readonly path: string;
  readonly symbol?: string | undefined;
  readonly source_revision: string;
  readonly content_digest: string;
  readonly line_start: number;
  readonly line_end: number;
  readonly content: string;
  readonly chunk?: ChunkDescriptor | undefined;
  readonly language?: string | undefined;
  readonly extraction_mode?: CodeExtractionMode | undefined;
  readonly fallback_reason?: string | null | undefined;
  readonly git_dirty?: boolean | undefined;
  readonly byte_start?: number | undefined;
  readonly byte_end?: number | undefined;
  readonly truncated?: boolean | undefined;
  readonly estimated_tokens?: number | undefined;
}

export interface LexicalSearchQuery {
  readonly scope: ScopeRef;
  readonly query: string;
  readonly pathGlob?: string | undefined;
  readonly maxHits?: number | undefined;
  readonly timeoutMs: number;
}

export interface LexicalSearchHit {
  readonly path: string;
  readonly line: number;
  readonly snippet: string;
  readonly source_revision: string;
}

export interface ListChunksRequest {
  readonly scope: ScopeRef;
  readonly path: string;
  readonly timeoutMs: number;
}

/**
 * Port hexagonal congelado na R4.1 para consumo do R3-CTX-DATA-PLANE
 * (web-tree-sitter, ripgrep, ctx://path#symbol e MCP read-only).
 * Zero dependências nativas/WASM nesta camada.
 */
export interface CodeProvider {
  readonly providerId: string;
  resolveUri(uri: string, query: CodeResolveQuery): Promise<CodeSliceResult>;
  searchLexical(query: LexicalSearchQuery): Promise<readonly LexicalSearchHit[]>;
  listChunks(request: ListChunksRequest): Promise<readonly ChunkDescriptor[]>;
}
