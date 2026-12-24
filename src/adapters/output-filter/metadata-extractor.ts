import { compareCodeUnits } from '../../domain/prefix-stability.js';
import type { OutputMetadata } from '../../ports/output-filter.js';

const ANSI_ESCAPE_RE = /\x1B(?:\[[0-?]*[ -/]*[@-~]|[@-Z\\-_])/g;
const CWD_RE = /^cwd:\s*(.+?)\s*$/mi;
const COMMAND_RE = /^command:\s*(.+?)\s*$/mi;
const DIFF_GIT_RE = /^diff --git a\/(\S+) b\/(\S+)\s*$/;
const TSC_ERROR_RE = /^([^\s(]+)\((\d+),(\d+)\):\s*error\s+(TS\d{4}):\s*(.+)$/;
const PY_TRACE_FILE_RE = /^\s*File\s+"([^"]+)",\s*line\s+(\d+)/;
const PY_NODE_FAILED_RE = /^([^\s:]+\.py::\S+)\s+FAILED\b/;
const PY_PASSED_RE = /\bPASSED\b/;
const HEADER_META_RE = /^(?:#\s*fixture:|cwd:|command:|exit_code:)\s*/i;
const GENERIC_PATH_RE =
  /(?:[A-Za-z]:[\\/][^\s"'():]+|(?:src|tests|lib|app|pkg|packages|scripts|contracts|design|docs)[\\/][A-Za-z0-9._\\/-]+\.[A-Za-z0-9]+)/g;

const DIAGNOSTIC_LINE_RE =
  /(?:Traceback \(most recent call last\):|\bPermissionError\b|\bAssertionError\b|\bValueError\b|\bTypeError\b|\bRuntimeError\b|\bSyntaxError\b|\bKeyError\b|\bException\b|\bFAILED\b|\bERROR\b|error\s+TS\d{4}:|^=+\s*FAILURES\s*=+|^=+\s*\d+\s+failed|^Found\s+\d+\s+errors?\s+in\s+\d+\s+files?)/;

export function stripAnsi(input: string): string {
  return input.replace(ANSI_ESCAPE_RE, '');
}

export function splitLinesNormalized(input: string): string[] {
  return stripAnsi(input).replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
}

function addUnique(set: Set<string>, value: string): void {
  const trimmed = value.trim();
  if (trimmed.length > 0) {
    set.add(trimmed);
  }
}

export function extractOutputMetadata(
  rawText: string,
  overrides: Partial<Pick<OutputMetadata, 'cwd' | 'command' | 'exit_code'>> = {},
): OutputMetadata {
  const clean = stripAnsi(rawText).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const cwdMatch = CWD_RE.exec(clean);
  const cmdMatch = COMMAND_RE.exec(clean);
  const exitMatches = [...clean.matchAll(/^exit_code:\s*(-?\d+)\s*$/gmi)];
  const lastExitMatch = exitMatches.length > 0 ? exitMatches[exitMatches.length - 1] : undefined;

  const cwd = overrides.cwd ?? cwdMatch?.[1]?.trim() ?? 'UNKNOWN';
  const command = overrides.command ?? cmdMatch?.[1]?.trim() ?? 'UNKNOWN';
  const parsedExit = lastExitMatch?.[1] !== undefined ? Number.parseInt(lastExitMatch[1], 10) : 0;
  const exitCode =
    overrides.exit_code ?? (Number.isInteger(parsedExit) ? parsedExit : 0);

  const lines = clean.split('\n');
  const diagnosticsSet = new Set<string>();
  const pathsSet = new Set<string>();

  let inTraceback = false;
  for (const line of lines) {
    const diffMatch = DIFF_GIT_RE.exec(line);
    if (diffMatch && diffMatch[2]) {
      addUnique(pathsSet, diffMatch[2]);
      continue;
    }

    const tscMatch = TSC_ERROR_RE.exec(line);
    if (tscMatch && tscMatch[1] && tscMatch[4]) {
      addUnique(pathsSet, tscMatch[1]);
      addUnique(diagnosticsSet, `${tscMatch[4]}: ${tscMatch[1]}(${tscMatch[2]},${tscMatch[3]})`);
      continue;
    }

    const pyFailMatch = PY_NODE_FAILED_RE.exec(line);
    if (pyFailMatch && pyFailMatch[1]) {
      const filePart = pyFailMatch[1].split('::')[0];
      if (filePart) {
        addUnique(pathsSet, filePart);
      }
      addUnique(diagnosticsSet, line);
      continue;
    }

    if (line.includes('Traceback (most recent call last):')) {
      inTraceback = true;
      addUnique(diagnosticsSet, line);
      continue;
    }

    const pyFileMatch = PY_TRACE_FILE_RE.exec(line);
    if (pyFileMatch && pyFileMatch[1]) {
      addUnique(pathsSet, pyFileMatch[1]);
      addUnique(diagnosticsSet, line);
      continue;
    }

    if (inTraceback) {
      if (line.startsWith('===') || line.trim().length === 0) {
        inTraceback = false;
      } else {
        addUnique(diagnosticsSet, line);
      }
    }

    if (DIAGNOSTIC_LINE_RE.test(line)) {
      addUnique(diagnosticsSet, line);
      const pathMatches = line.match(GENERIC_PATH_RE);
      if (pathMatches) {
        for (const p of pathMatches) {
          addUnique(pathsSet, p);
        }
      }
    }
  }

  const paths = [...pathsSet].sort(compareCodeUnits);
  const diagnostics = [...diagnosticsSet];
  const topDiagnostics = diagnostics.slice(0, 6).join(' | ');
  const summaryParts = [
    `cmd=${command}`,
    `cwd=${cwd}`,
    `exit_code=${exitCode}`,
    `diagnostics=${diagnostics.length}`,
    `paths=${paths.length}`,
  ];
  if (topDiagnostics.length > 0) {
    summaryParts.push(`signals=${topDiagnostics}`);
  }
  const summaryText = summaryParts.join(' ');

  return {
    cwd,
    command,
    exit_code: exitCode,
    diagnostics,
    paths,
    summary_text: summaryText,
  };
}

export {
  DIFF_GIT_RE,
  HEADER_META_RE,
  PY_NODE_FAILED_RE,
  PY_PASSED_RE,
  PY_TRACE_FILE_RE,
  TSC_ERROR_RE,
};
