import { createHash } from 'node:crypto';
import type { ModelProfile } from './token-budget.js';

export type ChunkBoundaryType =
  | 'heading'
  | 'section'
  | 'page'
  | 'paragraph'
  | 'table'
  | 'function'
  | 'class'
  | 'ast_node'
  | 'log_block'
  | 'dependency';

export type ChunkStatus = 'processed' | 'pending' | 'invalidated';

export interface ChunkDescriptor {
  readonly schema: 'aether.ChunkDescriptor/v1';
  readonly chunk_id: string;
  readonly artifact_id: string;
  readonly artifact_ref: string;
  readonly source_revision: string;
  readonly content_digest: string;
  readonly chunk_index: number;
  readonly boundary_type: ChunkBoundaryType;
  readonly heading_path: readonly string[];
  readonly byte_start: number;
  readonly byte_end: number;
  readonly line_start: number;
  readonly line_end: number;
  readonly estimated_tokens: number;
  readonly untrusted_data: boolean;
  readonly status: ChunkStatus;
  readonly depends_on_chunks: readonly string[];
  readonly restore_uri: string;
}

export interface ChunkCoverageSummary {
  readonly total_chunks: number;
  readonly processed_count: number;
  readonly pending_count: number;
  readonly invalidated_count: number;
  readonly processed_ids: readonly string[];
  readonly pending_ids: readonly string[];
  readonly invalidated_ids: readonly string[];
  readonly full_analysis_complete: boolean;
}

export interface StructuralChunkOptions {
  readonly artifactId: string;
  readonly artifactRef: string;
  readonly sourceRevision: string;
  readonly content: string;
  readonly untrustedData: boolean;
  readonly maxChunkTokens?: number | undefined;
  readonly initialStatus?: ChunkStatus | undefined;
  readonly estimateTokens?: ((text: string) => number) | undefined;
  readonly profile?: ModelProfile | undefined;
}

export interface StructuralChunkWithText {
  readonly descriptor: ChunkDescriptor;
  readonly text: string;
}

const HEADING_RE = /^(#{1,6})\s+(.+?)\s*$/;
const PAGE_MARKER_RE = /^(?:\f|---\s*page\s+\d+\s*---|===\s*page\s+\d+\s*===)/i;
const TABLE_LINE_RE = /^\s*\|.*\|\s*$/;
const CLASS_DEF_RE = /^\s*(?:export\s+)?(?:abstract\s+)?(?:class|struct|interface|enum)\s+[A-Za-z_]/;
const FUNC_DEF_RE =
  /^\s*(?:export\s+)?(?:async\s+)?(?:function|def|fn|pub\s+fn|func)\s+[A-Za-z_]/;
const DEP_LINE_RE = /^\s*(?:import\s+|from\s+\S+\s+import\s+|export\s+\{.*\}\s+from|use\s+\S+;|const\s+\w+\s*=\s*require\()/;
const LOG_LINE_RE =
  /^\s*(?:\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}|\[?(?:ERROR|WARN|INFO|DEBUG|TRACE|FATAL)\]?|Traceback\s+\(|at\s+\S+\s+\()/;

function defaultEstimateTokens(text: string): number {
  const bytes = Buffer.byteLength(text, 'utf8');
  return Math.max(1, Math.ceil(bytes / 4));
}

function sha256Prefixed(text: string): string {
  return `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;
}

interface RawLine {
  readonly text: string;
  readonly byteStart: number;
  readonly byteEnd: number;
  readonly lineNumber: number;
}

function splitLinesWithOffsets(content: string): RawLine[] {
  const lines: RawLine[] = [];
  let cursor = 0;
  let byteOffset = 0;
  let lineNumber = 1;

  while (cursor <= content.length) {
    const nl = content.indexOf('\n', cursor);
    const end = nl === -1 ? content.length : nl + 1;
    const rawLine = content.slice(cursor, end);
    const byteLen = Buffer.byteLength(rawLine, 'utf8');
    lines.push({
      text: rawLine.endsWith('\n') ? rawLine.slice(0, -1) : rawLine,
      byteStart: byteOffset,
      byteEnd: byteOffset + byteLen,
      lineNumber,
    });
    byteOffset += byteLen;
    lineNumber += 1;
    if (nl === -1) break;
    cursor = nl + 1;
    if (cursor === content.length) break;
  }

  return lines;
}

interface DraftSegment {
  boundaryType: ChunkBoundaryType;
  headingPath: readonly string[];
  byteStart: number;
  byteEnd: number;
  lineStart: number;
  lineEnd: number;
  lines: string[];
}

function classifyLineBoundary(line: string): ChunkBoundaryType | null {
  if (PAGE_MARKER_RE.test(line)) return 'page';
  if (HEADING_RE.test(line)) return 'heading';
  if (CLASS_DEF_RE.test(line)) return 'class';
  if (FUNC_DEF_RE.test(line)) return 'function';
  if (DEP_LINE_RE.test(line)) return 'dependency';
  if (TABLE_LINE_RE.test(line)) return 'table';
  if (LOG_LINE_RE.test(line)) return 'log_block';
  return null;
}

function segmentLines(rawLines: readonly RawLine[]): DraftSegment[] {
  const segments: DraftSegment[] = [];
  const headingStack: Array<{ level: number; title: string }> = [];
  let current: DraftSegment | null = null;

  const currentHeadingPath = (): string[] => headingStack.map((h) => h.title);

  const flush = (): void => {
    if (!current) return;
    if (current.lines.some((l) => l.trim().length > 0)) {
      segments.push(current);
    }
    current = null;
  };

  for (const raw of rawLines) {
    const trimmed = raw.text.trim();
    const headingMatch = HEADING_RE.exec(raw.text);
    if (headingMatch && headingMatch[1] && headingMatch[2]) {
      flush();
      const level = headingMatch[1].length;
      const title = headingMatch[2].trim();
      while (headingStack.length > 0) {
        const top = headingStack[headingStack.length - 1];
        if (top && top.level >= level) headingStack.pop();
        else break;
      }
      headingStack.push({ level, title });
      current = {
        boundaryType: 'section',
        headingPath: currentHeadingPath(),
        byteStart: raw.byteStart,
        byteEnd: raw.byteEnd,
        lineStart: raw.lineNumber,
        lineEnd: raw.lineNumber,
        lines: [raw.text],
      };
      continue;
    }

    const kind = classifyLineBoundary(raw.text);
    if (kind === 'page') {
      flush();
      current = {
        boundaryType: 'page',
        headingPath: currentHeadingPath(),
        byteStart: raw.byteStart,
        byteEnd: raw.byteEnd,
        lineStart: raw.lineNumber,
        lineEnd: raw.lineNumber,
        lines: [raw.text],
      };
      continue;
    }

    if (kind === 'function' || kind === 'class') {
      flush();
      current = {
        boundaryType: kind,
        headingPath: currentHeadingPath(),
        byteStart: raw.byteStart,
        byteEnd: raw.byteEnd,
        lineStart: raw.lineNumber,
        lineEnd: raw.lineNumber,
        lines: [raw.text],
      };
      continue;
    }

    if (kind === 'table' || kind === 'dependency' || kind === 'log_block') {
      if (!current || current.boundaryType !== kind) {
        flush();
        current = {
          boundaryType: kind,
          headingPath: currentHeadingPath(),
          byteStart: raw.byteStart,
          byteEnd: raw.byteEnd,
          lineStart: raw.lineNumber,
          lineEnd: raw.lineNumber,
          lines: [raw.text],
        };
      } else {
        current.lines.push(raw.text);
        current.byteEnd = raw.byteEnd;
        current.lineEnd = raw.lineNumber;
      }
      continue;
    }

    if (trimmed.length === 0) {
      if (current && (current.boundaryType === 'paragraph' || current.boundaryType === 'table')) {
        flush();
      } else if (current) {
        current.lines.push(raw.text);
        current.byteEnd = raw.byteEnd;
        current.lineEnd = raw.lineNumber;
      }
      continue;
    }

    if (!current) {
      current = {
        boundaryType: 'paragraph',
        headingPath: currentHeadingPath(),
        byteStart: raw.byteStart,
        byteEnd: raw.byteEnd,
        lineStart: raw.lineNumber,
        lineEnd: raw.lineNumber,
        lines: [raw.text],
      };
    } else {
      current.lines.push(raw.text);
      current.byteEnd = raw.byteEnd;
      current.lineEnd = raw.lineNumber;
    }
  }

  flush();
  return segments;
}

function splitOversizedSegment(
  seg: DraftSegment,
  maxTokens: number,
  estimate: (text: string) => number,
): DraftSegment[] {
  const joined = seg.lines.join('\n');
  if (estimate(joined) <= maxTokens || seg.lines.length <= 1) {
    return [seg];
  }

  const result: DraftSegment[] = [];
  let batchLines: string[] = [];
  let batchStartLine = seg.lineStart;
  let batchByteStart = seg.byteStart;
  let runningBytes = seg.byteStart;

  for (let i = 0; i < seg.lines.length; i += 1) {
    const line = seg.lines[i] ?? '';
    const lineBytes = Buffer.byteLength(line, 'utf8') + (i < seg.lines.length - 1 ? 1 : 0);
    const candidate = batchLines.length === 0 ? line : `${batchLines.join('\n')}\n${line}`;
    if (batchLines.length > 0 && estimate(candidate) > maxTokens) {
      result.push({
        boundaryType: seg.boundaryType,
        headingPath: seg.headingPath,
        byteStart: batchByteStart,
        byteEnd: runningBytes,
        lineStart: batchStartLine,
        lineEnd: batchStartLine + batchLines.length - 1,
        lines: batchLines,
      });
      batchLines = [line];
      batchStartLine = seg.lineStart + i;
      batchByteStart = runningBytes;
    } else {
      batchLines.push(line);
    }
    runningBytes += lineBytes;
  }

  if (batchLines.length > 0) {
    result.push({
      boundaryType: seg.boundaryType,
      headingPath: seg.headingPath,
      byteStart: batchByteStart,
      byteEnd: seg.byteEnd,
      lineStart: batchStartLine,
      lineEnd: seg.lineEnd,
      lines: batchLines,
    });
  }

  return result;
}

export function chunkContentStructurally(
  options: StructuralChunkOptions,
): readonly StructuralChunkWithText[] {
  const estimate = options.estimateTokens ?? defaultEstimateTokens;
  const maxChunkTokens = Math.max(16, options.maxChunkTokens ?? 2048);
  const initialStatus: ChunkStatus = options.initialStatus ?? 'pending';

  if (options.content.length === 0) {
    return [];
  }

  const rawLines = splitLinesWithOffsets(options.content);
  const rawSegments = segmentLines(rawLines);
  const expanded: DraftSegment[] = [];
  for (const seg of rawSegments) {
    expanded.push(...splitOversizedSegment(seg, maxChunkTokens, estimate));
  }

  const out: StructuralChunkWithText[] = [];
  for (let i = 0; i < expanded.length; i += 1) {
    const seg = expanded[i] as DraftSegment;
    const text = seg.lines.join('\n');
    const digest = sha256Prefixed(text);
    const shortHash = digest.slice(7, 19);
    const chunkId = `${options.artifactId}:${options.sourceRevision}:c${i}:${shortHash}`;
    const prevChunkId = i > 0 ? out[i - 1]?.descriptor.chunk_id : undefined;
    const dependsOnChunks =
      seg.boundaryType === 'section' || seg.boundaryType === 'page' || !prevChunkId
        ? []
        : [prevChunkId];

    const descriptor: ChunkDescriptor = {
      schema: 'aether.ChunkDescriptor/v1',
      chunk_id: chunkId,
      artifact_id: options.artifactId,
      artifact_ref: options.artifactRef,
      source_revision: options.sourceRevision,
      content_digest: digest,
      chunk_index: i,
      boundary_type: seg.boundaryType,
      heading_path: seg.headingPath,
      byte_start: seg.byteStart,
      byte_end: seg.byteEnd,
      line_start: seg.lineStart,
      line_end: seg.lineEnd,
      estimated_tokens: estimate(text),
      untrusted_data: options.untrustedData,
      status: initialStatus,
      depends_on_chunks: dependsOnChunks,
      restore_uri: `${options.artifactRef}@${options.sourceRevision}#chunk=${i}`,
    };

    out.push({ descriptor, text });
  }

  return out;
}

export function computeChunkCoverage(chunks: readonly ChunkDescriptor[]): ChunkCoverageSummary {
  const processedIds: string[] = [];
  const pendingIds: string[] = [];
  const invalidatedIds: string[] = [];

  for (const chunk of chunks) {
    if (chunk.status === 'processed') processedIds.push(chunk.chunk_id);
    else if (chunk.status === 'invalidated') invalidatedIds.push(chunk.chunk_id);
    else pendingIds.push(chunk.chunk_id);
  }

  const total = chunks.length;
  return {
    total_chunks: total,
    processed_count: processedIds.length,
    pending_count: pendingIds.length,
    invalidated_count: invalidatedIds.length,
    processed_ids: processedIds,
    pending_ids: pendingIds,
    invalidated_ids: invalidatedIds,
    full_analysis_complete:
      total > 0 && pendingIds.length === 0 && invalidatedIds.length === 0,
  };
}
