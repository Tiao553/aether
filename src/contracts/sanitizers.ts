import { EXIT_CODES, ProcessError } from './exit-codes.js';
import type { OutputFilterEngine } from '../ports/output-filter.js';

export const ARTIFACT_URI_PREFIX = 'artifact://sha256/';
export const ARTIFACT_URI_RE = /^artifact:\/\/sha256\/([0-9a-f]{64})$/;

export function formatArtifactUri(sha256: string): string {
  const normalized = sha256.toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(normalized)) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      `Digest SHA-256 inválido para artifact_uri: "${sha256}"`,
    );
  }
  return `${ARTIFACT_URI_PREFIX}${normalized}`;
}

export function parseArtifactUri(uri: string): string {
  const match = ARTIFACT_URI_RE.exec(uri);
  if (!match || !match[1]) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      `artifact_uri inválido (esperado artifact://sha256/<64-hex>): "${uri}"`,
    );
  }
  return match[1];
}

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

export const MAX_FTS5_QUERY_CHARS = 1024;
export const MAX_FTS5_QUERY_TERMS = 32;

export function buildSafeFts5Query(rawQuery: string): string {
  if (rawQuery.length > MAX_FTS5_QUERY_CHARS) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      `Consulta FTS5 excede o limite de ${MAX_FTS5_QUERY_CHARS} caracteres.`,
    );
  }
  const cleaned = rawQuery.replace(/\0/g, ' ').trim();
  const tokens = cleaned
    .split(/\s+/)
    .map((token) => token.trim())
    .filter((token) => token.length > 0);
  if (tokens.length === 0) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      'Consulta FTS5 vazia após sanitização.',
    );
  }
  if (tokens.length > MAX_FTS5_QUERY_TERMS) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      `Consulta FTS5 excede o limite de ${MAX_FTS5_QUERY_TERMS} termos.`,
    );
  }
  return tokens.map((token) => `"${token.replace(/"/g, '""')}"`).join(' AND ');
}
