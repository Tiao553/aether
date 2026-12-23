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

interface TscGroup {
  readonly code: string;
  readonly sampleMessage: string;
  readonly locations: string[];
}

export class SnipOutputFilter implements OutputFilter {
  readonly engine = 'snip' as const;

  filter(input: OutputFilterInput): OutputFilterResult {
    const metadata = extractOutputMetadata(input.rawText, input.metadata);
    const lines = splitLinesNormalized(input.rawText);

    const out: string[] = [
      `[filter=snip lineage=D3_TCP_MICRO_FOLD restore_uri=${input.restoreUri}]`,
      `cwd: ${metadata.cwd}`,
      `command: ${metadata.command}`,
      `exit_code: ${metadata.exit_code}`,
    ];

    const tscGroups = new Map<string, TscGroup>();
    const diffFiles: string[] = [];
    let collapsedPassed = 0;
    let collapsedDiffLines = 0;
    let inDiffFile = false;
    let inFailureBlock = false;
    let inTraceback = false;

    const flushPassed = (): void => {
      if (collapsedPassed > 0) {
        out.push(`[snip: collapsed ${collapsedPassed} passing lines]`);
        collapsedPassed = 0;
      }
    };

    for (const line of lines) {
      if (inDiffFile) {
        if (line.startsWith('exit_code:') || line.startsWith('=== ')) {
          inDiffFile = false;
        } else {
          collapsedDiffLines += 1;
          continue;
        }
      }

      if (HEADER_META_RE.test(line)) {
        continue;
      }

      const diffMatch = DIFF_GIT_RE.exec(line);
      if (diffMatch && diffMatch[2]) {
        inDiffFile = true;
        diffFiles.push(diffMatch[2]);
        continue;
      }

      const tscMatch = TSC_ERROR_RE.exec(line);
      if (tscMatch && tscMatch[1] && tscMatch[2] && tscMatch[3] && tscMatch[4] && tscMatch[5]) {
        const code = tscMatch[4];
        const fileLoc = `${tscMatch[1]}(${tscMatch[2]},${tscMatch[3]})`;
        let group = tscGroups.get(code);
        if (!group) {
          group = { code, sampleMessage: tscMatch[5].trim(), locations: [] };
          tscGroups.set(code, group);
        }
        group.locations.push(fileLoc);
        continue;
      }

      if (line.includes('=== FAILURES ===')) {
        flushPassed();
        inFailureBlock = true;
        out.push(line);
        continue;
      }

      if (inFailureBlock) {
        out.push(line);
        if (/^=+\s*\d+\s+(?:failed|passed)/i.test(line)) {
          inFailureBlock = false;
        }
        continue;
      }

      if (line.includes('Traceback (most recent call last):')) {
        flushPassed();
        inTraceback = true;
        out.push(line);
        continue;
      }

      if (inTraceback) {
        out.push(line);
        if (line.trim().length === 0 || line.startsWith('===')) {
          inTraceback = false;
        }
        continue;
      }

      if (PY_PASSED_RE.test(line)) {
        collapsedPassed += 1;
        continue;
      }

      const trimmed = line.trim();
      if (trimmed.length === 0) {
        continue;
      }

      if (
        trimmed.startsWith('===') ||
        trimmed.startsWith('collected ') ||
        trimmed.startsWith('platform ') ||
        /\bFAILED\b/.test(line) ||
        /\bERROR\b/.test(line) ||
        /\bPermissionError\b/.test(line) ||
        /^Found\s+\d+\s+errors?\s+in\s+\d+\s+files?/i.test(trimmed)
      ) {
        flushPassed();
        out.push(line);
      }
    }

    flushPassed();

    if (tscGroups.size > 0) {
      const sortedCodes = [...tscGroups.keys()].sort(compareCodeUnits);
      for (const code of sortedCodes) {
        const group = tscGroups.get(code);
        if (!group) continue;
        out.push(`[snip: ${code} count=${group.locations.length}] ${group.sampleMessage}`);
        out.push(`files: ${group.locations.join(', ')}`);
      }
    }

    if (diffFiles.length > 0) {
      const uniqueFiles = [...new Set(diffFiles)].sort(compareCodeUnits);
      out.push(
        `[snip: git-diff files=${uniqueFiles.length} collapsed_lines=${collapsedDiffLines}]`,
      );
      out.push(`files: ${uniqueFiles.join(', ')}`);
    }

    return {
      engine: this.engine,
      transform_lineage: 'D3_TCP_MICRO_FOLD',
      filtered_output: `${out.join('\n')}\n`,
      metadata,
    };
  }
}
