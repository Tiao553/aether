import { dirname } from 'node:path/posix';
import { compareCodeUnits } from '../../domain/prefix-stability.js';
import type {
  OutputFilter,
  OutputFilterInput,
  OutputFilterResult,
} from '../../ports/output-filter.js';
import {
  DIFF_GIT_RE,
  TSC_ERROR_RE,
  extractOutputMetadata,
  splitLinesNormalized,
} from './metadata-extractor.js';

const PY_PASSED_RE = /\bPASSED\b/;
const HEADER_META_RE = /^(?:#\s*fixture:|cwd:|command:|exit_code:)\s*/i;

function compactPathWithLegend(
  rawPath: string,
  dirToAlias: Map<string, string>,
  aliasOrder: string[],
): string {
  const normalized = rawPath.replace(/\\/g, '/');
  const dir = dirname(normalized);
  if (!dir || dir === '.') return normalized;
  let alias = dirToAlias.get(dir);
  if (!alias) {
    alias = `@d${aliasOrder.length}`;
    dirToAlias.set(dir, alias);
    aliasOrder.push(`${alias}=${dir}/`);
  }
  const base = normalized.slice(dir.length + 1);
  return `${alias}/${base}`;
}

export class RtkOutputFilter implements OutputFilter {
  readonly engine = 'rtk' as const;

  filter(input: OutputFilterInput): OutputFilterResult {
    const metadata = extractOutputMetadata(input.rawText, input.metadata);
    const lines = splitLinesNormalized(input.rawText);

    const dirToAlias = new Map<string, string>();
    const aliasOrder: string[] = [];

    const passedLines: string[] = [];
    const failedLines: string[] = [];
    const tracebackLines: string[] = [];
    const summaryLines: string[] = [];
    const tscByCode = new Map<string, { message: string; refs: string[] }>();
    const diffPaths: string[] = [];

    let inTraceback = false;
    let inFailures = false;

    for (const line of lines) {
      if (HEADER_META_RE.test(line)) continue;

      const diffMatch = DIFF_GIT_RE.exec(line);
      if (diffMatch && diffMatch[2]) {
        diffPaths.push(diffMatch[2]);
        continue;
      }

      const tscMatch = TSC_ERROR_RE.exec(line);
      if (tscMatch && tscMatch[1] && tscMatch[2] && tscMatch[3] && tscMatch[4] && tscMatch[5]) {
        const code = tscMatch[4];
        const ref = `${compactPathWithLegend(tscMatch[1], dirToAlias, aliasOrder)}:${tscMatch[2]}:${tscMatch[3]}`;
        let bucket = tscByCode.get(code);
        if (!bucket) {
          bucket = { message: tscMatch[5].trim(), refs: [] };
          tscByCode.set(code, bucket);
        }
        bucket.refs.push(ref);
        continue;
      }

      if (line.includes('=== FAILURES ===')) {
        inFailures = true;
        tracebackLines.push(line);
        continue;
      }
      if (inFailures) {
        tracebackLines.push(line);
        if (/^=+\s*\d+\s+(?:failed|passed)/i.test(line)) {
          inFailures = false;
        }
        continue;
      }

      if (line.includes('Traceback (most recent call last):')) {
        inTraceback = true;
        tracebackLines.push(line);
        continue;
      }
      if (inTraceback) {
        tracebackLines.push(line);
        if (line.trim().length === 0 || line.startsWith('===')) {
          inTraceback = false;
        }
        continue;
      }

      if (PY_PASSED_RE.test(line)) {
        passedLines.push(line);
        continue;
      }
      if (/\bFAILED\b/.test(line) || /\bERROR\b/.test(line) || /\bPermissionError\b/.test(line)) {
        failedLines.push(line);
        continue;
      }
      if (/^Found\s+\d+\s+errors?\s+in\s+\d+\s+files?/i.test(line.trim())) {
        summaryLines.push(line.trim());
      }
    }

    const out: string[] = [
      `[filter=rtk lineage=D3_TCP_MICRO_FOLD restore_uri=${input.restoreUri}]`,
      `cwd: ${metadata.cwd}`,
      `command: ${metadata.command}`,
      `exit_code: ${metadata.exit_code}`,
    ];
    const legendInsertIndex = out.length;

    if (passedLines.length > 0) {
      out.push(`passed: ${passedLines.length}`);
    }
    if (failedLines.length > 0) {
      out.push(`failed: ${failedLines.length}`);
      for (const fl of failedLines) {
        out.push(`  ! ${fl}`);
      }
    }
    if (tracebackLines.length > 0) {
      out.push('traceback:');
      for (const tl of tracebackLines) {
        out.push(`  ${tl}`);
      }
    }
    if (tscByCode.size > 0) {
      for (const code of [...tscByCode.keys()].sort(compareCodeUnits)) {
        const bucket = tscByCode.get(code);
        if (!bucket) continue;
        out.push(`diag ${code} (${bucket.refs.length}): ${bucket.message}`);
        out.push(`  refs: ${bucket.refs.join(' ')}`);
      }
    }
    if (diffPaths.length > 0) {
      const compactDiff = [...new Set(diffPaths)]
        .sort(compareCodeUnits)
        .map((p) => compactPathWithLegend(p, dirToAlias, aliasOrder));
      out.push(`diff_files (${compactDiff.length}): ${compactDiff.join(' ')}`);
    }
    if (aliasOrder.length > 0) {
      out.splice(legendInsertIndex, 0, `legend: ${aliasOrder.join(' ')}`);
    }
    for (const s of summaryLines) {
      out.push(`summary: ${s}`);
    }

    return {
      engine: this.engine,
      transform_lineage: 'D3_TCP_MICRO_FOLD',
      filtered_output: `${out.join('\n')}\n`,
      metadata,
    };
  }
}
