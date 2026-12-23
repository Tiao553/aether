import { lstatSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { EXIT_CODES, ProcessError } from '../../contracts/exit-codes.js';
import { loadSchemaRegistry, resolvePackageRoot } from '../../contracts/registry.js';
import { ContractValidator } from '../../contracts/validator.js';

export const MAX_CONTRACT_FILE_BYTES = 10 * 1024 * 1024;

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

  const maxBytes = options.maxBytes ?? MAX_CONTRACT_FILE_BYTES;
  const resolvedPath = resolve(options.filePath);
  let stats;
  try {
    stats = lstatSync(resolvedPath);
  } catch (err: unknown) {
    const code = (err as NodeJS.ErrnoException | undefined)?.code;
    if (code === 'ENOENT' || code === 'ENOTDIR') {
      throw new ProcessError(
        EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
        'INVALID_SCHEMA_OR_ARGS',
        `Arquivo não encontrado: ${options.filePath}`,
      );
    }
    const message = err instanceof Error ? err.message : String(err);
    throw new ProcessError(
      EXIT_CODES.OPERATIONAL_FAILURE,
      'OPERATIONAL_FAILURE',
      `Erro de I/O ao inspecionar ${options.filePath}: ${message}`,
    );
  }

  if (stats.isSymbolicLink() || !stats.isFile()) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      `Caminho informado deve ser um arquivo regular (symlinks e diretórios proibidos): ${options.filePath}`,
    );
  }

  if (stats.size > maxBytes) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      `Arquivo excede o tamanho máximo permitido (${stats.size} > ${maxBytes} bytes): ${options.filePath}`,
      [{ size_bytes: stats.size, max_bytes: maxBytes }],
    );
  }

  let rawContent: string;
  try {
    rawContent = readFileSync(resolvedPath, 'utf8');
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    throw new ProcessError(
      EXIT_CODES.OPERATIONAL_FAILURE,
      'OPERATIONAL_FAILURE',
      `Falha ao ler arquivo ${options.filePath}: ${message}`,
    );
  }

  let payload: unknown;
  try {
    payload = JSON.parse(rawContent) as unknown;
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      `JSON malformado em ${options.filePath}: ${message}`,
    );
  }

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
