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
