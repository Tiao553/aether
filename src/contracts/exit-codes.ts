export const EXIT_CODES = {
  OK: 0,
  INVALID_SCHEMA_OR_ARGS: 2,
  BLOCKED_REQUIRED_CONTEXT: 3,
  CAS_REVISION_CONFLICT: 4,
  PROVIDER_UNAVAILABLE: 5,
  OPERATIONAL_FAILURE: 6,
} as const;

export type ExitCode = (typeof EXIT_CODES)[keyof typeof EXIT_CODES];
export type ExitCodeName = keyof typeof EXIT_CODES;
export type DomainExitCode =
  | typeof EXIT_CODES.BLOCKED_REQUIRED_CONTEXT
  | typeof EXIT_CODES.CAS_REVISION_CONFLICT;
export type ProcessExitCode =
  | typeof EXIT_CODES.INVALID_SCHEMA_OR_ARGS
  | typeof EXIT_CODES.PROVIDER_UNAVAILABLE
  | typeof EXIT_CODES.OPERATIONAL_FAILURE;

export interface ExitCodeDescriptor {
  readonly code: ExitCode;
  readonly symbol: ExitCodeName;
  readonly category: 'success' | 'contract_or_usage' | 'domain_decision' | 'dependency_error' | 'operational_error';
  readonly stdout: 'json' | 'empty';
  readonly stderr: 'empty' | 'json';
  readonly description: string;
}

export const EXIT_CODE_METADATA: readonly ExitCodeDescriptor[] = [
  {
    code: EXIT_CODES.OK,
    symbol: 'OK',
    category: 'success',
    stdout: 'json',
    stderr: 'empty',
    description: 'Operação concluída com sucesso; stdout contém exatamente 1 documento JSON válido.',
  },
  {
    code: EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
    symbol: 'INVALID_SCHEMA_OR_ARGS',
    category: 'contract_or_usage',
    stdout: 'empty',
    stderr: 'json',
    description: 'Payload inválido, versão de schema incompatível ou argumentos CLI inválidos (zero efeitos).',
  },
  {
    code: EXIT_CODES.BLOCKED_REQUIRED_CONTEXT,
    symbol: 'BLOCKED_REQUIRED_CONTEXT',
    category: 'domain_decision',
    stdout: 'json',
    stderr: 'empty',
    description: 'Contexto obrigatório (L0) excede orçamento útil ou referência obrigatória está ausente.',
  },
  {
    code: EXIT_CODES.CAS_REVISION_CONFLICT,
    symbol: 'CAS_REVISION_CONFLICT',
    category: 'domain_decision',
    stdout: 'json',
    stderr: 'empty',
    description: 'Conflito de concorrência otimista (expected_revision divergente).',
  },
  {
    code: EXIT_CODES.PROVIDER_UNAVAILABLE,
    symbol: 'PROVIDER_UNAVAILABLE',
    category: 'dependency_error',
    stdout: 'empty',
    stderr: 'json',
    description: 'Provider obrigatório indisponível (provider opcional não bloqueia).',
  },
  {
    code: EXIT_CODES.OPERATIONAL_FAILURE,
    symbol: 'OPERATIONAL_FAILURE',
    category: 'operational_error',
    stdout: 'empty',
    stderr: 'json',
    description: 'Falha inesperada de I/O, ambiente ou erro interno.',
  },
] as const;

export class DomainDecisionError extends Error {
  readonly exitCode: DomainExitCode;
  readonly code: ExitCodeName;
  readonly payload: Record<string, unknown>;

  constructor(
    exitCode: DomainExitCode,
    code: ExitCodeName,
    message: string,
    payload: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'DomainDecisionError';
    this.exitCode = exitCode;
    this.code = code;
    this.payload = payload;
  }
}

export class ProcessError extends Error {
  readonly exitCode: ProcessExitCode;
  readonly code: ExitCodeName;
  readonly details?: readonly Record<string, unknown>[];

  constructor(
    exitCode: ProcessExitCode,
    code: ExitCodeName,
    message: string,
    details?: readonly Record<string, unknown>[],
  ) {
    super(message);
    this.name = 'ProcessError';
    this.exitCode = exitCode;
    this.code = code;
    if (details !== undefined) {
      this.details = details;
    }
  }
}

export const SECRET_KEY_PATTERN =
  /(?:^(?:[a-z0-9_-]*[_-])?(?:access|auth|refresh|bearer|id|api|session|oauth|csrf|jwt)[_-]?token$|^token$|secret|password|passwd|api[_-]?key|authorization|private[_-]?key|cookie)/i;

const UNSAFE_OBJECT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export function redactMessage(message: string): string {
  return message
    .replace(
      /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
      '[REDACTED_PRIVATE_KEY]',
    )
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----/g, '[REDACTED_PRIVATE_KEY]')
    .replace(
      /\b((?:Proxy-)?Authorization\s*:\s*)(Digest)\s+[^\r\n;]+/gi,
      '$1$2 [REDACTED]',
    )
    .replace(
      /\b((?:Proxy-)?Authorization\s*:\s*)(Basic|Token|Bearer)\s+\S+/gi,
      '$1$2 [REDACTED]',
    )
    .replace(/\b(Bearer)\s+[A-Za-z0-9._~+/=-]+/gi, '$1 [REDACTED]')
    .replace(
      /\b(set-cookie|cookie)\s*([:=])\s*(?:"[^"]*"|'[^']*'|[^\s;"']+(?:\s*;\s*[^;\r\n]+)*)/gi,
      '$1$2[REDACTED]',
    )
    .replace(
      /\b((?:[a-z0-9_-]*[_-])?(?:secret(?:[_-][a-z0-9_-]+)?|password|passwd|api[_-]?key|private[_-]?key|access[_-]?token|auth[_-]?token|refresh[_-]?token|bearer[_-]?token|id[_-]?token|session[_-]?token|oauth[_-]?token|csrf[_-]?token|jwt[_-]?token)|token|x-api-key|authorization)\s*([:=])\s*(?!(?:Basic|Digest|Token|Bearer)\s+\[REDACTED\])(?:"[^"]*"|'[^']*'|\S+)/gi,
      '$1$2[REDACTED]',
    )
    .replace(/\bghp_[A-Za-z0-9]{20,}\b/g, '[REDACTED_TOKEN]')
    .replace(/\bgithub_pat_[A-Za-z0-9_]{22,}\b/g, '[REDACTED_TOKEN]')
    .replace(/\bAKIA[0-9A-Z]{16}\b/g, '[REDACTED_KEY]')
    .replace(/\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g, '[REDACTED_TOKEN]')
    .replace(/\bAIza[0-9A-Za-z\-_]{35}\b/g, '[REDACTED_KEY]')
    .replace(/\bsk-[A-Za-z0-9_-]{20,}\b/g, '[REDACTED_KEY]')
    .replace(/:\/\/([^:@\s/]+):([^@\s/]+)@/g, '://[REDACTED]:[REDACTED]@');
}

export function redactValue(value: unknown, seen: WeakSet<object> = new WeakSet()): unknown {
  if (value instanceof Error) {
    return {
      name: value.name,
      message: redactMessage(value.message),
    };
  }
  if (Array.isArray(value)) {
    if (seen.has(value)) {
      return '[Circular]';
    }
    seen.add(value);
    return value.map((item) => redactValue(item, seen));
  }
  if (value !== null && typeof value === 'object') {
    if (seen.has(value)) {
      return '[Circular]';
    }
    seen.add(value);
    const out = Object.create(null) as Record<string, unknown>;
    for (const [key, val] of Object.entries(value)) {
      if (UNSAFE_OBJECT_KEYS.has(key)) {
        continue;
      }
      out[key] = SECRET_KEY_PATTERN.test(key) ? '[REDACTED]' : redactValue(val, seen);
    }
    return out;
  }
  if (typeof value === 'string') {
    return redactMessage(value);
  }
  return value;
}

export function formatProcessError(error: ProcessError): Record<string, unknown> {
  const base: Record<string, unknown> = {
    code: error.code,
    exit_code: error.exitCode,
    message: redactMessage(error.message),
  };
  if (error.details !== undefined) {
    base['details'] = redactValue(error.details);
  }
  return base;
}
