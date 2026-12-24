/**
 * Reads the task authorizations of a project, file by file: one broken file never hides the valid
 * ones. Only file names are reported, never content.
 */
import type { ContractValidator } from '../contracts/validator.js';
import type { TaskAuthorizationPayload } from '../domain/authorization.js';
import type { ProviderFile, ProviderFilesResult } from '../ports/provider-files.js';

export const AUTHORIZATION_SCHEMA = 'themis.TaskAuthorization/v3';

export type { ProviderFile, ProviderFilesResult };

export interface AuthorizationRead {
  readonly authorizations: readonly TaskAuthorizationPayload[];
  /** Unreadable files plus authorization files that fail their schema. */
  readonly unreadable: readonly string[];
  /** The folder holds more files than admission takes. */
  readonly overLimit: boolean;
}

/** Throws only when the directory itself cannot be trusted or listed. */
export async function readAuthorizations(input: {
  readonly providersDir: string;
  readonly loadProviderFiles: (dir: string) => Promise<ProviderFilesResult>;
  readonly validator: () => Promise<ContractValidator>;
}): Promise<AuthorizationRead> {
  const loaded = await input.loadProviderFiles(input.providersDir);
  const unreadable = [...loaded.unreadable];
  const authorizations: TaskAuthorizationPayload[] = [];
  const raw = loaded.files.filter((f) => f.payload['schema'] === AUTHORIZATION_SCHEMA);
  const overLimit = loaded.overLimit === true;
  if (raw.length === 0) return { authorizations, unreadable, overLimit };
  const validator = await input.validator();
  for (const { file, payload } of raw) {
    if (validator.validate(AUTHORIZATION_SCHEMA, payload).valid) {
      authorizations.push(payload as unknown as TaskAuthorizationPayload);
    } else {
      unreadable.push(file);
    }
  }
  return { authorizations, unreadable, overLimit };
}
