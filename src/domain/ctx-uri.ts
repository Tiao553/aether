// Parser puro de URIs ctx:// — zero node:fs, zero node:path, zero ProcessError.

export type CtxUriTarget =
  | { readonly kind: 'file' }
  | { readonly kind: 'symbol'; readonly symbol: string }
  | { readonly kind: 'line_range'; readonly lineStart: number; readonly lineEnd: number };

export interface ParsedCtxUri {
  readonly raw: string;
  /** Caminho relativo POSIX normalizado (nunca inicia com '/', nunca contém '..' ou '.'). */
  readonly path: string;
  readonly target: CtxUriTarget;
}

export class CtxUriSyntaxError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CtxUriSyntaxError';
  }
}

const LINE_RANGE_RE = /^L([1-9]\d*)(?:-L([1-9]\d*))?$/;
const INVALID_LINE_RANGE_RE = /^L(?:0(?:\b|$|-)|\d+-)/;
const SYMBOL_RE = /^[A-Za-z_][A-Za-z0-9_]*(?:(?:\.|::)[A-Za-z_][A-Za-z0-9_]*)*$/;
const WIN_DRIVE_RE = /^[A-Za-z]:/;

export function parseCtxUri(raw: string): ParsedCtxUri {
  if (
    typeof raw !== 'string' ||
    raw.length === 0 ||
    raw !== raw.trim() ||
    !raw.startsWith('ctx://') ||
    /[\0\r\n\t]/.test(raw) ||
    raw.includes('?') ||
    raw.includes('@')
  ) {
    throw new CtxUriSyntaxError(`URI ctx:// inválida: "${raw}"`);
  }

  const rest = raw.slice('ctx://'.length);
  const hashIdx = rest.indexOf('#');
  const rawPath = hashIdx === -1 ? rest : rest.slice(0, hashIdx);
  const rawFrag = hashIdx === -1 ? undefined : rest.slice(hashIdx + 1);

  if (
    rawPath.length === 0 ||
    rawPath.startsWith('/') ||
    rawPath.includes('\\') ||
    WIN_DRIVE_RE.test(rawPath)
  ) {
    throw new CtxUriSyntaxError(`Caminho inválido em URI ctx://: "${raw}"`);
  }

  const segments = rawPath.split('/');
  for (const seg of segments) {
    if (seg.length === 0 || seg === '.' || seg === '..') {
      throw new CtxUriSyntaxError(`Segmento de caminho proibido em URI ctx://: "${raw}"`);
    }
  }
  const normalizedPath = segments.join('/');

  if (rawFrag === undefined) {
    return { raw, path: normalizedPath, target: { kind: 'file' } };
  }

  if (rawFrag.length === 0) {
    throw new CtxUriSyntaxError(`Fragmento vazio em URI ctx://: "${raw}"`);
  }

  const lineMatch = LINE_RANGE_RE.exec(rawFrag);
  if (lineMatch && lineMatch[1]) {
    const lineStart = Number.parseInt(lineMatch[1], 10);
    const lineEnd = lineMatch[2] ? Number.parseInt(lineMatch[2], 10) : lineStart;
    if (lineEnd < lineStart) {
      throw new CtxUriSyntaxError(`Intervalo de linhas invertido em URI ctx://: "${raw}"`);
    }
    return { raw, path: normalizedPath, target: { kind: 'line_range', lineStart, lineEnd } };
  }

  if (INVALID_LINE_RANGE_RE.test(rawFrag)) {
    throw new CtxUriSyntaxError(`Intervalo de linhas inválido em URI ctx://: "${raw}"`);
  }

  if (!SYMBOL_RE.test(rawFrag)) {
    throw new CtxUriSyntaxError(`Símbolo inválido em URI ctx://: "${raw}"`);
  }

  return { raw, path: normalizedPath, target: { kind: 'symbol', symbol: rawFrag } };
}
