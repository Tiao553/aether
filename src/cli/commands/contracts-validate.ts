import { EXIT_CODES, ProcessError } from '../../contracts/exit-codes.js';
import { loadSchemaRegistry, resolvePackageRoot } from '../../contracts/registry.js';
import { ContractValidator } from '../../contracts/validator.js';
import {
  MAX_CLI_INPUT_BYTES,
  assertNotUncPath,
  readRegularJsonFileSync,
} from '../shared.js';

export const MAX_CONTRACT_FILE_BYTES = MAX_CLI_INPUT_BYTES;

export interface ContractsValidateOptions {
  readonly filePath: string;
  readonly schemaId: string;
  readonly maxBytes?: number;
}

export interface ContractsValidateReport {
  readonly valid: true;
  readonly schema_id: string;
  readonly file: string;
  readonly errors: readonly [];
}

export function runContractsValidate(
  options: ContractsValidateOptions,
  rootDir: string = resolvePackageRoot(),
): ContractsValidateReport {
  if (options.filePath.trim().length === 0) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      'Caminho do arquivo JSON não informado para "contracts validate".',
    );
  }
  if (options.schemaId.trim().length === 0) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      'Flag obrigatória --schema <id> não informada para "contracts validate".',
    );
  }

  // BL-R41-01: paridade UNC + validação regular/ancestral compartilhada via shared.ts.
  assertNotUncPath(options.filePath, 'contracts validate');
  const maxBytes = options.maxBytes ?? MAX_CONTRACT_FILE_BYTES;
  const payload = readRegularJsonFileSync(options.filePath, {
    maxBytes,
    label: 'contracts validate',
  });

  const registry = loadSchemaRegistry(rootDir);
  const validator = new ContractValidator(registry);
  const result = validator.validate(options.schemaId, payload);

  if (!result.valid) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      `Payload inválido para o schema ${options.schemaId}.`,
      result.errors.map((issue) => ({
        instancePath: issue.instancePath,
        keyword: issue.keyword,
        message: issue.message,
      })),
    );
  }

  return {
    valid: true,
    schema_id: options.schemaId,
    file: options.filePath,
    errors: [],
  };
}
