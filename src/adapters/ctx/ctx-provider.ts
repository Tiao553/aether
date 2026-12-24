import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  DomainDecisionError,
  EXIT_CODES,
  ProcessError,
} from '../../contracts/exit-codes.js';
import {
  chunkContentStructurally,
  type ChunkBoundaryType,
  type ChunkDescriptor,
  type StructuralChunkWithText,
} from '../../domain/structural-chunker.js';
import type { ModelProfile } from '../../domain/token-budget.js';
import type {
  CodeExtractionMode,
  CodeProvider,
  CodeResolveQuery,
  CodeSliceResult,
  LexicalSearchHit,
  LexicalSearchQuery,
  ListChunksRequest,
} from '../../ports/code-provider.js';
import type { TokenCounter } from '../../ports/token-counter.js';
import { CalibratedLexicalTokenCounter } from '../token-counter/calibrated-lexical.js';
import {
  assertExpectedRevision,
  resolveGitFreshness,
} from './git-freshness.js';
import { searchLexicalWithRipgrepOrNode } from './ripgrep-search.js';
import {
  detectCtxLanguage,
  extractSymbolsWithTreesitter,
  findExtractedAstSymbol,
  isTier1AstLanguage,
} from './treesitter-wasm.js';
import {
  MAX_CTX_FILE_BYTES,
  normalizeRelativePosixPathStrict,
  parseCtxUriStrict,
  resolveContainedCtxPath,
} from './uri-parser.js';

export interface CtxTreesitterCodeProviderOptions {
  readonly rootDir: string;
  readonly grammarsDir?: string | undefined;
  readonly rgBin?: string | undefined;
  readonly rgArgsPrefix?: readonly string[] | undefined;
  readonly gitBin?: string | undefined;
  readonly maxFileBytes?: number | undefined;
  readonly tokenCounter?: TokenCounter | undefined;
  readonly profile?: ModelProfile | undefined;
  readonly beforeWasmParseHook?: (() => Promise<void>) | undefined;
}

const DEFAULT_CTX_MODEL_PROFILE: ModelProfile = {
  id: 'gpt-4.1',
  input_limit: 128_000,
  output_reserve: 4_096,
  lacuna_ratio: 0.25,
};

function sha256Prefixed(text: string): string {
  return `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
}

function stableArtifactId(relPosixPath: string): string {
  const hash = createHash('sha256').update(relPosixPath, 'utf8').digest('hex').slice(0, 12);
  return `ctx_${hash}`;
}

interface LineSpan {
  readonly lineNumber: number;
  readonly text: string;
  readonly byteStart: number;
  readonly byteEnd: number;
}

function indexLines(content: string): LineSpan[] {
  const spans: LineSpan[] = [];
  let cursor = 0;
  let byteOffset = 0;
  let lineNumber = 1;

  while (cursor <= content.length) {
    const nl = content.indexOf('\n', cursor);
    const end = nl === -1 ? content.length : nl + 1;
    const rawLine = content.slice(cursor, end);
    const byteLen = Buffer.byteLength(rawLine, 'utf8');
    let cleanText = rawLine.endsWith('\n') ? rawLine.slice(0, -1) : rawLine;
    if (cleanText.endsWith('\r')) {
      cleanText = cleanText.slice(0, -1);
    }
    spans.push({
      lineNumber,
      text: cleanText,
      byteStart: byteOffset,
      byteEnd: byteOffset + byteLen,
    });
    byteOffset += byteLen;
    lineNumber += 1;
    if (nl === -1) break;
    cursor = nl + 1;
    if (cursor === content.length) break;
  }

  return spans;
}

function validateTimeoutMs(timeoutMs: number): void {
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 60_000) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      `timeoutMs inválido (esperado inteiro em 1..60000): ${String(timeoutMs)}`,
    );
  }
}

function validateMaxTokens(maxTokens: number | undefined): void {
  if (maxTokens === undefined) return;
  if (!Number.isInteger(maxTokens) || maxTokens < 16 || maxTokens > 200_000) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      `maxTokens inválido (esperado inteiro em 16..200000): ${String(maxTokens)}`,
    );
  }
}

interface BoundedSlice {
  readonly content: string;
  readonly lineStart: number;
  readonly lineEnd: number;
  readonly byteStart: number;
  readonly byteEnd: number;
  readonly estimatedTokens: number;
  readonly truncated: boolean;
}

function enforceMaxTokensOnSlice(
  content: string,
  lineStart: number,
  lineEnd: number,
  byteStart: number,
  maxTokens: number | undefined,
  countTokens: (text: string) => number,
): BoundedSlice {
  const initialTokens = countTokens(content);
  const fullByteEnd = byteStart + Buffer.byteLength(content, 'utf8');
  if (maxTokens === undefined || initialTokens <= maxTokens) {
    return {
      content,
      lineStart,
      lineEnd,
      byteStart,
      byteEnd: fullByteEnd,
      estimatedTokens: initialTokens,
      truncated: false,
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
    const finalTokens = countTokens(truncatedContent);
    return {
      content: truncatedContent,
      lineStart,
      lineEnd: lineStart + kept.length - 1,
      byteStart,
      byteEnd: byteStart + Buffer.byteLength(truncatedContent, 'utf8'),
      estimatedTokens: finalTokens,
      truncated: true,
    };
  }

  // Única linha maior que maxTokens: truncagem determinística por busca binária em code points.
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
  const finalTokens = countTokens(truncatedContent);
  return {
    content: truncatedContent,
    lineStart,
    lineEnd: lineStart,
    byteStart,
    byteEnd: byteStart + Buffer.byteLength(truncatedContent, 'utf8'),
    estimatedTokens: finalTokens,
    truncated: true,
  };
}

function findStructuralChunkForSymbol(
  chunks: readonly StructuralChunkWithText[],
  symbol: string,
): StructuralChunkWithText | undefined {
  const dotParts = symbol.split(/\.|::/);
  const shortSymbol = dotParts[dotParts.length - 1] ?? symbol;

  for (const item of chunks) {
    if (
      item.descriptor.heading_path.some(
        (h) => h === symbol || h === shortSymbol || h.toLowerCase() === symbol.toLowerCase(),
      )
    ) {
      return item;
    }
  }

  const escaped = shortSymbol.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const declRe = new RegExp(`\\b${escaped}\\b`);
  for (const item of chunks) {
    if (declRe.test(item.text)) {
      return item;
    }
  }
  return undefined;
}

export class CtxTreesitterCodeProvider implements CodeProvider {
  readonly providerId = 'ctx_treesitter';

  private readonly rootDir: string;
  private readonly grammarsDir: string | undefined;
  private readonly rgBin: string | undefined;
  private readonly rgArgsPrefix: readonly string[] | undefined;
  private readonly gitBin: string | undefined;
  private readonly maxFileBytes: number;
  private readonly tokenCounter: TokenCounter;
  private readonly profile: ModelProfile;
  private readonly beforeWasmParseHook: (() => Promise<void>) | undefined;

  constructor(options: CtxTreesitterCodeProviderOptions) {
    this.rootDir = options.rootDir;
    this.grammarsDir = options.grammarsDir;
    this.rgBin = options.rgBin;
    this.rgArgsPrefix = options.rgArgsPrefix;
    this.gitBin = options.gitBin;
    this.maxFileBytes = options.maxFileBytes ?? MAX_CTX_FILE_BYTES;
    this.tokenCounter = options.tokenCounter ?? new CalibratedLexicalTokenCounter();
    this.profile = options.profile ?? DEFAULT_CTX_MODEL_PROFILE;
    this.beforeWasmParseHook = options.beforeWasmParseHook;
  }

  private countTokens(text: string): number {
    return this.tokenCounter.count(text, this.profile);
  }

  async resolveUri(uri: string, query: CodeResolveQuery): Promise<CodeSliceResult> {
    const parsed = parseCtxUriStrict(uri);
    validateTimeoutMs(query.timeoutMs);
    validateMaxTokens(query.maxTokens);

    const contained = resolveContainedCtxPath(
      this.rootDir,
      parsed.path,
      uri,
      this.maxFileBytes,
    );

    let rawBytes: Buffer;
    try {
      rawBytes = readFileSync(contained.fullPath);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new ProcessError(
        EXIT_CODES.OPERATIONAL_FAILURE,
        'OPERATIONAL_FAILURE',
        `Falha ao ler arquivo ${contained.relPosixPath}: ${msg}`,
      );
    }

    const source = rawBytes.toString('utf8');
    const language = detectCtxLanguage(contained.relPosixPath);
    const artifactId = stableArtifactId(contained.relPosixPath);

    const freshnessPromise = resolveGitFreshness(
      contained.rootReal,
      contained.relPosixPath,
      rawBytes,
      query.timeoutMs,
      { gitBin: this.gitBin },
    );

    const shouldPreloadTreesitter =
      parsed.target.kind !== 'line_range' &&
      isTier1AstLanguage(language) &&
      query.expectedRevision === undefined;
    const astOutcomePromise = shouldPreloadTreesitter
      ? extractSymbolsWithTreesitter(contained.relPosixPath, source, {
          grammarsDir: this.grammarsDir,
          timeoutMs: query.timeoutMs,
          beforeParseHook: this.beforeWasmParseHook,
        })
      : undefined;

    const freshness = await freshnessPromise;

    if (query.expectedRevision !== undefined) {
      assertExpectedRevision(query.expectedRevision, freshness, uri);
    }

    let sliceContent = source;
    let lineStart = 1;
    let lineEnd = Math.max(1, indexLines(source).length);
    let byteStart = 0;
    let boundaryType: ChunkBoundaryType = 'section';
    let headingPath: readonly string[] = [contained.relPosixPath];
    let symbolOut: string | undefined;
    let extractionMode: CodeExtractionMode;
    let fallbackReason: string | null = null;
    let chunkIndex = 0;

    if (parsed.target.kind === 'line_range') {
      // Caminho rápido de faixa de linhas: ZERO carregamento de WASM.
      const spans = indexLines(source);
      if (parsed.target.lineStart > spans.length) {
        throw new DomainDecisionError(
          EXIT_CODES.BLOCKED_REQUIRED_CONTEXT,
          'BLOCKED_REQUIRED_CONTEXT',
          `Intervalo de linhas fora dos limites do arquivo ${contained.relPosixPath} (L${parsed.target.lineStart} > ${spans.length}).`,
          {
            status: 'blocked',
            reason: 'line_range_out_of_bounds',
            uri,
            line_start: parsed.target.lineStart,
            total_lines: spans.length,
          },
        );
      }
      const clampedEnd = Math.min(parsed.target.lineEnd, spans.length);
      const selected = spans.slice(parsed.target.lineStart - 1, clampedEnd);
      sliceContent = selected.map((s) => s.text).join('\n');
      lineStart = parsed.target.lineStart;
      lineEnd = clampedEnd;
      byteStart = selected[0]?.byteStart ?? 0;
      boundaryType = 'section';
      headingPath = [`L${lineStart}-L${lineEnd}`];
      extractionMode = 'line_range';
      fallbackReason = null;
    } else if (!isTier1AstLanguage(language)) {
      // Linguagens não-AST (MD, JSON, YAML, logs, texto): ZERO carregamento de WASM.
      extractionMode = 'structural_fallback';
      fallbackReason = 'non_ast_language';
      const chunks = chunkContentStructurally({
        artifactId,
        artifactRef: uri,
        sourceRevision: freshness.sourceRevision,
        content: source,
        untrustedData: true,
        maxChunkTokens: query.maxTokens ?? 4096,
        initialStatus: 'processed',
        estimateTokens: (t) => this.countTokens(t),
      });

      if (parsed.target.kind === 'symbol') {
        const matched = findStructuralChunkForSymbol(chunks, parsed.target.symbol);
        if (!matched) {
          throw new DomainDecisionError(
            EXIT_CODES.BLOCKED_REQUIRED_CONTEXT,
            'BLOCKED_REQUIRED_CONTEXT',
            `Símbolo "${parsed.target.symbol}" não encontrado em ${contained.relPosixPath}.`,
            {
              status: 'blocked',
              reason: 'symbol_not_found',
              uri,
              symbol: parsed.target.symbol,
              path: contained.relPosixPath,
            },
          );
        }
        symbolOut = parsed.target.symbol;
        sliceContent = matched.text;
        lineStart = matched.descriptor.line_start;
        lineEnd = matched.descriptor.line_end;
        byteStart = matched.descriptor.byte_start;
        boundaryType = matched.descriptor.boundary_type;
        headingPath = matched.descriptor.heading_path;
        chunkIndex = matched.descriptor.chunk_index;
      } else if (chunks.length > 0) {
        const first = chunks[0] as StructuralChunkWithText;
        boundaryType = first.descriptor.boundary_type;
        headingPath =
          first.descriptor.heading_path.length > 0
            ? first.descriptor.heading_path
            : [contained.relPosixPath];
        sliceContent = source;
        lineStart = 1;
        lineEnd = Math.max(1, indexLines(source).length);
        byteStart = 0;
      }
    } else {
      // Linguagem Tier-1: aguarda resultado WASM (já iniciado em paralelo ao Git) com fallback estrutural D3.
      const astOutcome = await (astOutcomePromise ??
        extractSymbolsWithTreesitter(contained.relPosixPath, source, {
          grammarsDir: this.grammarsDir,
          timeoutMs: query.timeoutMs,
          beforeParseHook: this.beforeWasmParseHook,
        }));

      if (astOutcome.ok) {
        extractionMode = 'treesitter_wasm';
        fallbackReason = null;

        if (parsed.target.kind === 'symbol') {
          const found = findExtractedAstSymbol(astOutcome.symbols, parsed.target.symbol);
          if (!found) {
            throw new DomainDecisionError(
              EXIT_CODES.BLOCKED_REQUIRED_CONTEXT,
              'BLOCKED_REQUIRED_CONTEXT',
              `Símbolo "${parsed.target.symbol}" não encontrado via AST em ${contained.relPosixPath}.`,
              {
                status: 'blocked',
                reason: 'symbol_not_found',
                uri,
                symbol: parsed.target.symbol,
                path: contained.relPosixPath,
              },
            );
          }
          symbolOut = parsed.target.symbol;
          sliceContent = found.content;
          lineStart = found.lineStart;
          lineEnd = found.lineEnd;
          byteStart = found.byteStart;
          boundaryType = found.boundaryType;
          headingPath = found.headingPath;
          chunkIndex = Math.max(0, astOutcome.symbols.indexOf(found));
        } else {
          sliceContent = source;
          lineStart = 1;
          lineEnd = Math.max(1, indexLines(source).length);
          byteStart = 0;
          boundaryType = 'ast_node';
          headingPath = [contained.relPosixPath];
        }
      } else {
        // Fallback determinístico puro D3 em caso de gramática ausente, timeout ou erro WASM.
        extractionMode = 'structural_fallback';
        fallbackReason = astOutcome.reason;
        const chunks = chunkContentStructurally({
          artifactId,
          artifactRef: uri,
          sourceRevision: freshness.sourceRevision,
          content: source,
          untrustedData: true,
          maxChunkTokens: query.maxTokens ?? 4096,
          initialStatus: 'processed',
          estimateTokens: (t) => this.countTokens(t),
        });

        if (parsed.target.kind === 'symbol') {
          symbolOut = parsed.target.symbol;
          const matched = findStructuralChunkForSymbol(chunks, parsed.target.symbol) ?? chunks[0];
          if (matched) {
            sliceContent = matched.text;
            lineStart = matched.descriptor.line_start;
            lineEnd = matched.descriptor.line_end;
            byteStart = matched.descriptor.byte_start;
            boundaryType = matched.descriptor.boundary_type;
            headingPath = matched.descriptor.heading_path;
            chunkIndex = matched.descriptor.chunk_index;
          }
        } else if (chunks.length > 0) {
          const first = chunks[0] as StructuralChunkWithText;
          boundaryType = first.descriptor.boundary_type;
          headingPath =
            first.descriptor.heading_path.length > 0
              ? first.descriptor.heading_path
              : [contained.relPosixPath];
        }
      }
    }

    const bounded = enforceMaxTokensOnSlice(
      sliceContent,
      lineStart,
      lineEnd,
      byteStart,
      query.maxTokens,
      (t) => this.countTokens(t),
    );

    const sliceDigest = sha256Prefixed(bounded.content);
    const shortHash = sliceDigest.slice(7, 19);
    const chunkId = `${artifactId}:${freshness.sourceRevision}:c${chunkIndex}:${shortHash}`;
    const restoreUri = `${uri}@${freshness.sourceRevision}#L${bounded.lineStart}-L${bounded.lineEnd}`;

    const chunk: ChunkDescriptor = {
      schema: 'aether.ChunkDescriptor/v1',
      chunk_id: chunkId,
      artifact_id: artifactId,
      artifact_ref: uri,
      source_revision: freshness.sourceRevision,
      content_digest: sliceDigest,
      chunk_index: chunkIndex,
      boundary_type: boundaryType,
      heading_path: headingPath,
      byte_start: bounded.byteStart,
      byte_end: bounded.byteEnd,
      line_start: bounded.lineStart,
      line_end: bounded.lineEnd,
      estimated_tokens: bounded.estimatedTokens,
      untrusted_data: true,
      status: 'processed',
      depends_on_chunks: [],
      restore_uri: restoreUri,
    };

    return {
      uri,
      path: contained.relPosixPath,
      symbol: symbolOut,
      source_revision: freshness.sourceRevision,
      content_digest: sliceDigest,
      line_start: bounded.lineStart,
      line_end: bounded.lineEnd,
      content: bounded.content,
      chunk,
      language,
      extraction_mode: extractionMode,
      fallback_reason: fallbackReason,
      git_dirty: freshness.gitDirty,
      byte_start: bounded.byteStart,
      byte_end: bounded.byteEnd,
      truncated: bounded.truncated,
      estimated_tokens: bounded.estimatedTokens,
    };
  }

  async searchLexical(query: LexicalSearchQuery): Promise<readonly LexicalSearchHit[]> {
    return searchLexicalWithRipgrepOrNode(
      {
        rootDir: this.rootDir,
        rgBin: this.rgBin,
        rgArgsPrefix: this.rgArgsPrefix,
        gitBin: this.gitBin,
        maxFileBytes: this.maxFileBytes,
      },
      query,
    );
  }

  async listChunks(request: ListChunksRequest): Promise<readonly ChunkDescriptor[]> {
    validateTimeoutMs(request.timeoutMs);
    const relPosix = normalizeRelativePosixPathStrict(request.path, 'listChunks.path');
    const uri = `ctx://${relPosix}`;
    const contained = resolveContainedCtxPath(this.rootDir, relPosix, uri, this.maxFileBytes);
    const rawBytes = readFileSync(contained.fullPath);
    const freshness = await resolveGitFreshness(
      contained.rootReal,
      contained.relPosixPath,
      rawBytes,
      request.timeoutMs,
      { gitBin: this.gitBin },
    );

    const source = rawBytes.toString('utf8');
    const language = detectCtxLanguage(contained.relPosixPath);
    const artifactId = stableArtifactId(contained.relPosixPath);

    if (isTier1AstLanguage(language)) {
      const astOutcome = await extractSymbolsWithTreesitter(contained.relPosixPath, source, {
        grammarsDir: this.grammarsDir,
        timeoutMs: request.timeoutMs,
        beforeParseHook: this.beforeWasmParseHook,
      });
      if (astOutcome.ok && astOutcome.symbols.length > 0) {
        return astOutcome.symbols.map((sym, idx): ChunkDescriptor => {
          const digest = sha256Prefixed(sym.content);
          const shortHash = digest.slice(7, 19);
          return {
            schema: 'aether.ChunkDescriptor/v1',
            chunk_id: `${artifactId}:${freshness.sourceRevision}:c${idx}:${shortHash}`,
            artifact_id: artifactId,
            artifact_ref: `${uri}#${sym.name}`,
            source_revision: freshness.sourceRevision,
            content_digest: digest,
            chunk_index: idx,
            boundary_type: sym.boundaryType,
            heading_path: sym.headingPath,
            byte_start: sym.byteStart,
            byte_end: sym.byteEnd,
            line_start: sym.lineStart,
            line_end: sym.lineEnd,
            estimated_tokens: this.countTokens(sym.content),
            untrusted_data: true,
            status: 'pending',
            depends_on_chunks: [],
            restore_uri: `${uri}#${sym.name}@${freshness.sourceRevision}`,
          };
        });
      }
    }

    return chunkContentStructurally({
      artifactId,
      artifactRef: uri,
      sourceRevision: freshness.sourceRevision,
      content: source,
      untrustedData: true,
      initialStatus: 'pending',
      estimateTokens: (t) => this.countTokens(t),
    }).map((item) => item.descriptor);
  }
}
