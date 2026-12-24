/** `.aether/providers` as read for the hook and `host status`: a bad file only drops itself. */
export interface ProviderFile {
  readonly file: string;
  readonly payload: Record<string, unknown>;
}

export interface ProviderFilesResult {
  readonly files: readonly ProviderFile[];
  /** Names of the files that could not be read or parsed. */
  readonly unreadable: readonly string[];
  /** More JSON files than admission takes; authorizations are still read. */
  readonly overLimit?: boolean;
}
