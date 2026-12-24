import { Ajv2020, type ErrorObject } from 'ajv/dist/2020.js';
import addFormatsImport from 'ajv-formats';
import { EXIT_CODES, ProcessError } from './exit-codes.js';
import type { SchemaRegistry } from './registry.js';

export interface ValidationIssue {
  readonly instancePath: string;
  readonly keyword: string;
  readonly message: string;
}

export interface ValidationResult {
  readonly valid: boolean;
  readonly schemaId: string;
  readonly errors: readonly ValidationIssue[];
}

type FormatsOptions = {
  readonly formats?: readonly string[];
  readonly keywords?: boolean;
};
type FormatsInstaller = (instance: Ajv2020, options?: FormatsOptions) => unknown;

export function installAjvFormats(ajv: Ajv2020): void {
  const options: FormatsOptions = { formats: ['date-time', 'uri'], keywords: false };
  const candidate = addFormatsImport as unknown as
    | FormatsInstaller
    | { readonly default?: FormatsInstaller };
  if (typeof candidate === 'function') {
    candidate(ajv, options);
    return;
  }
  if (candidate && typeof candidate.default === 'function') {
    candidate.default(ajv, options);
    return;
  }
  throw new ProcessError(
    EXIT_CODES.OPERATIONAL_FAILURE,
    'OPERATIONAL_FAILURE',
    'Não foi possível inicializar o plugin ajv-formats em modo ESM.',
  );
}

export interface ContractValidatorOptions {
  readonly eagerCompile?: boolean;
}

export class ContractValidator {
  private readonly ajv: Ajv2020;
  private readonly registry: SchemaRegistry;

  constructor(registry: SchemaRegistry, options: ContractValidatorOptions = {}) {
    this.registry = registry;
    this.ajv = new Ajv2020({
      strict: true,
      allErrors: true,
      validateFormats: true,
    });
    installAjvFormats(this.ajv);

    for (const entry of registry.list()) {
      this.ajv.addSchema(entry.schema, entry.$id);
    }

    if (options.eagerCompile !== false) {
      // Compila todos os schemas antecipadamente para garantir strict mode com 0 erros/warnings.
      for (const entry of registry.list()) {
        const fn = this.ajv.getSchema(entry.$id);
        if (!fn) {
          throw new ProcessError(
            EXIT_CODES.OPERATIONAL_FAILURE,
            'OPERATIONAL_FAILURE',
            `Falha ao compilar schema strict: ${entry.id}`,
          );
        }
      }
    }
  }

  validate(schemaId: string, payload: unknown): ValidationResult {
    const entry = this.registry.get(schemaId);
    if (!entry) {
      throw new ProcessError(
        EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
        'INVALID_SCHEMA_OR_ARGS',
        `Schema não registrado ou versão não suportada: ${schemaId}`,
        [
          {
            received: schemaId,
            supported: this.registry.list().map((s) => s.id),
          },
        ],
      );
    }

    if (
      payload !== null &&
      typeof payload === 'object' &&
      !Array.isArray(payload) &&
      'schema' in payload
    ) {
      const rawSchema = (payload as Record<string, unknown>)['schema'];
      if (typeof rawSchema === 'string' && rawSchema !== schemaId) {
        throw new ProcessError(
          EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
          'INVALID_SCHEMA_OR_ARGS',
          `Incompatibilidade de versão/schema: esperado ${schemaId}, recebido ${rawSchema}`,
          [
            {
              expected: schemaId,
              received: rawSchema,
            },
          ],
        );
      }
    }

    const validateFn = this.ajv.getSchema(entry.$id);
    if (!validateFn) {
      throw new ProcessError(
        EXIT_CODES.OPERATIONAL_FAILURE,
        'OPERATIONAL_FAILURE',
        `Falha interna ao recuperar validador compilado: ${schemaId}`,
      );
    }

    const valid = Boolean(validateFn(payload));
    const errors: ValidationIssue[] = (validateFn.errors ?? []).map((err: ErrorObject) => ({
      instancePath: err.instancePath,
      keyword: err.keyword,
      message: err.message ?? 'Erro de validação',
    }));

    return { valid, schemaId, errors };
  }
}
