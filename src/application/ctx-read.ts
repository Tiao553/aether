import { createHash } from 'node:crypto';
import {
  DomainDecisionError,
  EXIT_CODES,
  ProcessError,
} from '../contracts/exit-codes.js';
import type { ContractValidator } from '../contracts/validator.js';
import { CtxUriSyntaxError, parseCtxUri } from '../domain/ctx-uri.js';
import type { ScopeRef } from '../domain/layers.js';
import type { ChunkDescriptor } from '../domain/structural-chunker.js';
import type { ModelProfile } from '../domain/token-budget.js';
import type { CodeExtractionMode, CodeProvider } from '../ports/code-provider.js';
import type { TokenCounter } from '../ports/token-counter.js';

export const DEFAULT_CTX_TIMEOUT_MS = 2000;
export const MIN_CTX_TIMEOUT_MS = 1;
export const MAX_CTX_TIMEOUT_MS = 60_000;

export const DEFAULT_CTX_MAX_TOKENS = 4096;
export const MIN_CTX_MAX_TOKENS = 16;
export const MAX_CTX_MAX_TOKENS = 200_000;

export type CtxReadLanguage =
  | 'typescript'
  | 'tsx'
  | 'javascript'
  | 'python'
  | 'sql'
  | 'rust'
  | 'markdown'
  | 'json'
  | 'yaml'
  | 'log'
  | 'text';

const ALLOWED_LANGUAGES: ReadonlySet<string> = new Set<CtxReadLanguage>([
  'typescript',
  'tsx',
  'javascript',
  'python',
  'sql',
  'rust',
  'markdown',
  'json',
  'yaml',
  'log',
  'text',
]);

const DEFAULT_CTX_MODEL_PROFILE: ModelProfile = {
  id: 'gpt-4.1',
  input_limit: 128_000,
  output_reserve: 4_096,
  lacuna_ratio: 0.25,
};

const EXPECTED_HEX_RE = /^[0-9a-f]{7,40}$/;
const EXPECTED_GIT_HEX_RE = /^git:([0-9a-f]{7,40})$/;
const ACTUAL_CLEAN_GIT_RE = /^git:([0-9a-f]{40})$/;

export interface CtxReadResult {
  readonly schema: 'aether.CtxReadResult/v1';
  readonly status: 'ok';
  readonly uri: string;
  readonly path: string;
  readonly symbol: string | null;
  readonly language: CtxReadLanguage;
  readonly extraction_mode: CodeExtractionMode;
  readonly fallback_reason: string | null;
  readonly source_revision: string;
  readonly git_dirty: boolean;
  readonly content_digest: string;
  readonly line_start: number;
  readonly line_end: number;
  readonly byte_start: number;
  readonly byte_end: number;
  readonly estimated_tokens: number;
  readonly truncated: boolean;
  readonly untrusted_data: true;
  readonly ast_excluded_from_context: true;
  readonly chunk: ChunkDescriptor;
  readonly content: string;
}

export interface ReadCtxUriInput {
  readonly uri: string;
  readonly scope: ScopeRef;
  readonly codeProvider: CodeProvider;
  readonly tokenCounter: TokenCounter;
  readonly validator: ContractValidator;
  readonly timeoutMs?: number | undefined;
  readonly maxTokens?: number | undefined;
  readonly expectedGitRev?: string | undefined;
  readonly modelProfile?: ModelProfile | undefined;
}

function sha256Prefixed(text: string): string {
  return `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
}

function normalizeLanguage(raw: string | undefined): CtxReadLanguage {
  if (raw !== undefined && ALLOWED_LANGUAGES.has(raw)) {
    return raw as CtxReadLanguage;
  }
  return 'text';
}

function normalizeExtractionMode(raw: CodeExtractionMode | undefined): CodeExtractionMode {
  if (raw === 'treesitter_wasm' || raw === 'structural_fallback' || raw === 'line_range') {
    return raw;
  }
  return 'structural_fallback';
}

function matchesExpectedRevisionPure(expectedRaw: string, actualRevision: string): boolean {
  const expected = expectedRaw.trim();
  if (expected.length === 0) return false;
  if (expected === actualRevision) return true;

  const cleanActual = ACTUAL_CLEAN_GIT_RE.exec(actualRevision);
  if (!cleanActual?.[1]) return false;
  const actualSha = cleanActual[1];

  const lower = expected.toLowerCase();
  const gitPrefixed = EXPECTED_GIT_HEX_RE.exec(lower);
  if (gitPrefixed?.[1]) {
    return actualSha.startsWith(gitPrefixed[1]);
  }
  if (EXPECTED_HEX_RE.test(lower)) {
    return actualSha.startsWith(lower);
  }
  return false;
}

interface BoundedContent {
  readonly content: string;
  readonly lineEnd: number;
  readonly byteEnd: number;
  readonly estimatedTokens: number;
  readonly truncated: boolean;
}

function enforceTokenBound(
  content: string,
  lineStart: number,
  lineEnd: number,
  byteStart: number,
  maxTokens: number,
  alreadyTruncated: boolean,
  countTokens: (text: string) => number,
): BoundedContent {
  const initialTokens = countTokens(content);
  const fullByteEnd = byteStart + Buffer.byteLength(content, 'utf8');
  if (initialTokens <= maxTokens) {
    return {
      content,
      lineEnd: Math.max(lineStart, lineEnd),
      byteEnd: fullByteEnd,
      estimatedTokens: initialTokens,
      truncated: alreadyTruncated,
    };
  }

  const lines = content.split('\n');
  const kept: string[] = [];
  for (const line of lines) {
    const candidate = kept.length === 0 ? line : `${kept.join('\n')}\n${line}`;
    if (countTokens(candidate) <= maxTokens) {
      kept.push(line);
    } else {
      break;
    }
  }

  if (kept.length > 0) {
    const truncatedContent = kept.join('\n');
    return {
      content: truncatedContent,
      lineEnd: lineStart + kept.length - 1,
      byteEnd: byteStart + Buffer.byteLength(truncatedContent, 'utf8'),
      estimatedTokens: countTokens(truncatedContent),
      truncated: true,
    };
  }

  const chars = Array.from(content);
  let lo = 0;
  let hi = chars.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    const probe = chars.slice(0, mid).join('');
    if (countTokens(probe) <= maxTokens) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  const truncatedContent = chars.slice(0, Math.max(1, lo)).join('');
  return {
    content: truncatedContent,
    lineEnd: lineStart,
    byteEnd: byteStart + Buffer.byteLength(truncatedContent, 'utf8'),
    estimatedTokens: countTokens(truncatedContent),
    truncated: true,
  };
}

export async function readCtxUri(input: ReadCtxUriInput): Promise<CtxReadResult> {
  try {
    parseCtxUri(input.uri);
  } catch (err: unknown) {
    if (err instanceof CtxUriSyntaxError) {
      throw new ProcessError(
        EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
        'INVALID_SCHEMA_OR_ARGS',
        err.message,
      );
    }
    throw err;
  }

  const timeoutMs = input.timeoutMs ?? DEFAULT_CTX_TIMEOUT_MS;
  if (
    !Number.isInteger(timeoutMs) ||
    timeoutMs < MIN_CTX_TIMEOUT_MS ||
    timeoutMs > MAX_CTX_TIMEOUT_MS
  ) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      `Flag --timeout-ms inválida (esperado inteiro em ${MIN_CTX_TIMEOUT_MS}..${MAX_CTX_TIMEOUT_MS}): ${String(timeoutMs)}`,
    );
  }

  const maxTokens = input.maxTokens ?? DEFAULT_CTX_MAX_TOKENS;
  if (
    !Number.isInteger(maxTokens) ||
    maxTokens < MIN_CTX_MAX_TOKENS ||
    maxTokens > MAX_CTX_MAX_TOKENS
  ) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      `Flag --max-tokens inválida (esperado inteiro em ${MIN_CTX_MAX_TOKENS}..${MAX_CTX_MAX_TOKENS}): ${String(maxTokens)}`,
    );
  }

  const expectedGitRev =
    input.expectedGitRev !== undefined ? input.expectedGitRev.trim() : undefined;
  if (expectedGitRev !== undefined && (expectedGitRev.length === 0 || /[\0\r\n]/.test(expectedGitRev))) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      `Flag --expected-git-rev inválida: "${input.expectedGitRev ?? ''}"`,
    );
  }

  const slice = await input.codeProvider.resolveUri(input.uri, {
    scope: input.scope,
    timeoutMs,
    maxTokens,
    ...(expectedGitRev !== undefined ? { expectedRevision: expectedGitRev } : {}),
  });

  if (
    expectedGitRev !== undefined &&
    !matchesExpectedRevisionPure(expectedGitRev, slice.source_revision)
  ) {
    throw new DomainDecisionError(
      EXIT_CODES.BLOCKED_REQUIRED_CONTEXT,
      'BLOCKED_REQUIRED_CONTEXT',
      `Revisão Git divergente para ${input.uri}: esperado "${expectedGitRev}", atual "${slice.source_revision}".`,
      {
        status: 'blocked',
        reason: 'stale_git_revision',
        uri: input.uri,
        expected_revision: expectedGitRev,
        actual_revision: slice.source_revision,
      },
    );
  }

  const profile = input.modelProfile ?? DEFAULT_CTX_MODEL_PROFILE;
  const lineStart = Math.max(1, slice.line_start);
  const byteStart = Math.max(0, slice.byte_start ?? slice.chunk?.byte_start ?? 0);
  const bounded = enforceTokenBound(
    slice.content,
    lineStart,
    slice.line_end,
    byteStart,
    maxTokens,
    slice.truncated ?? false,
    (text) => input.tokenCounter.count(text, profile),
  );

  const contentDigest = sha256Prefixed(bounded.content);
  const gitDirty = slice.git_dirty ?? slice.source_revision.includes('+dirty:');
  const extractionMode = normalizeExtractionMode(slice.extraction_mode);
  const language = normalizeLanguage(slice.language);
  const fallbackReason =
    typeof slice.fallback_reason === 'string' && slice.fallback_reason.length > 0
      ? slice.fallback_reason
      : null;
  const symbol =
    typeof slice.symbol === 'string' && slice.symbol.length > 0 ? slice.symbol : null;

  const baseArtifactId = `ctx_${createHash('sha256').update(slice.path, 'utf8').digest('hex').slice(0, 12)}`;
  const shortDigest = contentDigest.slice(7, 19);
  const baseChunk = slice.chunk;
  const chunk: ChunkDescriptor = baseChunk
    ? {
        ...baseChunk,
        schema: 'aether.ChunkDescriptor/v1',
        source_revision: slice.source_revision,
        content_digest: contentDigest,
        byte_start: byteStart,
        byte_end: bounded.byteEnd,
        line_start: lineStart,
        line_end: bounded.lineEnd,
        estimated_tokens: bounded.estimatedTokens,
        untrusted_data: true,
        restore_uri: `${input.uri}@${slice.source_revision}#L${lineStart}-L${bounded.lineEnd}`,
      }
    : {
        schema: 'aether.ChunkDescriptor/v1',
        chunk_id: `${baseArtifactId}:${slice.source_revision}:c0:${shortDigest}`,
        artifact_id: baseArtifactId,
        artifact_ref: input.uri,
        source_revision: slice.source_revision,
        content_digest: contentDigest,
        chunk_index: 0,
        boundary_type: 'section',
        heading_path: [slice.path],
        byte_start: byteStart,
        byte_end: bounded.byteEnd,
        line_start: lineStart,
        line_end: bounded.lineEnd,
        estimated_tokens: bounded.estimatedTokens,
        untrusted_data: true,
        status: 'processed',
        depends_on_chunks: [],
        restore_uri: `${input.uri}@${slice.source_revision}#L${lineStart}-L${bounded.lineEnd}`,
      };

  const result: CtxReadResult = {
    schema: 'aether.CtxReadResult/v1',
    status: 'ok',
    uri: slice.uri,
    path: slice.path,
    symbol,
    language,
    extraction_mode: extractionMode,
    fallback_reason: fallbackReason,
    source_revision: slice.source_revision,
    git_dirty: gitDirty,
    content_digest: contentDigest,
    line_start: lineStart,
    line_end: bounded.lineEnd,
    byte_start: byteStart,
    byte_end: bounded.byteEnd,
    estimated_tokens: bounded.estimatedTokens,
    truncated: bounded.truncated,
    untrusted_data: true,
    ast_excluded_from_context: true,
    chunk,
    content: bounded.content,
  };

  const validation = input.validator.validate('aether.CtxReadResult/v1', result);
  if (!validation.valid) {
    throw new ProcessError(
      EXIT_CODES.OPERATIONAL_FAILURE,
      'OPERATIONAL_FAILURE',
      'Saída interna de ctx read falhou na validação de contrato aether.CtxReadResult/v1.',
      validation.errors.map((err) => ({
        instancePath: err.instancePath,
        keyword: err.keyword,
        message: err.message,
      })),
    );
  }

  return result;
}
