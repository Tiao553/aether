import { EXIT_CODES, ProcessError } from '../contracts/exit-codes.js';

export type OutputFilterEngine = 'snip' | 'rtk';
export type TransformLineage = 'RAW_OFFLOAD' | 'D3_TCP_MICRO_FOLD';

export interface OutputMetadata {
  readonly cwd: string;
  readonly command: string;
  readonly exit_code: number;
  readonly diagnostics: readonly string[];
  readonly paths: readonly string[];
  readonly summary_text: string;
}

export interface OutputFilterInput {
  readonly rawText: string;
  readonly restoreUri: string;
  readonly metadata?: Partial<Pick<OutputMetadata, 'cwd' | 'command' | 'exit_code'>>;
}

export interface OutputFilterResult {
  readonly engine: OutputFilterEngine;
  readonly transform_lineage: 'D3_TCP_MICRO_FOLD';
  readonly filtered_output: string;
  readonly metadata: OutputMetadata;
}

export interface OutputFilter {
  readonly engine: OutputFilterEngine;
  filter(input: OutputFilterInput): OutputFilterResult;
}

export type OutputFilterFactory = (engine: OutputFilterEngine) => OutputFilter;

export type OutputMetadataExtractor = (
  rawText: string,
  overrides?: Partial<Pick<OutputMetadata, 'cwd' | 'command' | 'exit_code'>>,
) => OutputMetadata;

export interface ExclusiveEngineSelection {
  readonly engineFlag?: string | undefined;
  readonly snip?: boolean | undefined;
  readonly rtk?: boolean | undefined;
  readonly engines?: readonly string[] | undefined;
  readonly defaultEngine?: OutputFilterEngine | undefined;
}

function normalizeEngineCandidate(raw: string): string {
  const normalized = raw.trim().toLowerCase();
  if (normalized.length === 0) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      'Flag --engine não pode ser vazia. Valores aceitos: "snip" ou "rtk" (mutuamente exclusivos).',
    );
  }
  if (normalized.includes(',') || normalized.includes('+') || normalized.includes('|')) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      `Rewrites concorrentes proibidos (Snip XOR RTK): "${raw}".`,
    );
  }
  return normalized;
}

export function validateExclusiveEngine(selection: ExclusiveEngineSelection): OutputFilterEngine {
  const chosen: string[] = [];

  if (selection.snip === true) {
    chosen.push('snip');
  }
  if (selection.rtk === true) {
    chosen.push('rtk');
  }
  if (selection.engines !== undefined) {
    for (const item of selection.engines) {
      chosen.push(normalizeEngineCandidate(item));
    }
  }
  if (selection.engineFlag !== undefined) {
    chosen.push(normalizeEngineCandidate(selection.engineFlag));
  }

  const unique = [...new Set(chosen)];
  for (const candidate of unique) {
    if (candidate !== 'snip' && candidate !== 'rtk') {
      throw new ProcessError(
        EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
        'INVALID_SCHEMA_OR_ARGS',
        `Engine de OutputFilter inválido: "${candidate}". Valores aceitos: "snip" ou "rtk".`,
      );
    }
  }

  if (unique.length > 1) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      'Rewrites concorrentes proibidos: escolha apenas "snip" XOR "rtk", nunca ambos simultaneamente.',
      [{ requested_engines: unique }],
    );
  }

  if (unique.length === 1) {
    return unique[0] as OutputFilterEngine;
  }

  return selection.defaultEngine ?? 'snip';
}
