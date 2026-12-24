import { readFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, win32 } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';
import { compareCodeUnits } from '../domain/prefix-stability.js';
import { EXIT_CODES, ProcessError } from './exit-codes.js';

export interface ManifestCommandEntry {
  readonly id: string;
  readonly description?: string;
  readonly round?: string;
}

export interface ManifestContractEntry {
  readonly id: string;
  readonly file: string;
  readonly producer: string;
  readonly consumer: string;
}

export interface AetherManifest {
  readonly name: string;
  readonly cli_version: string;
  readonly ecosystem: string;
  readonly contract_standard: string;
  readonly json_schema_draft: string;
  readonly runtime: {
    readonly node_min: string;
    readonly sqlite_driver: string;
    readonly determinism: string;
  };
  readonly commands: {
    readonly active_r0: readonly ManifestCommandEntry[];
    readonly active_r1?: readonly ManifestCommandEntry[];
    readonly active_r2?: readonly ManifestCommandEntry[];
    readonly active_r3?: readonly ManifestCommandEntry[];
    readonly active_r4?: readonly ManifestCommandEntry[];
    readonly active_r5?: readonly ManifestCommandEntry[];
    readonly planned: readonly ManifestCommandEntry[];
  };
  readonly contracts: readonly ManifestContractEntry[];
  readonly exit_codes: Readonly<Record<string, string>>;
}

export interface SchemaEntry {
  readonly id: string;
  readonly $id: string;
  readonly file: string;
  readonly producer: string;
  readonly consumer: string;
  readonly schema: Record<string, unknown>;
}

export function resolvePackageRoot(): string {
  const currentDir = dirname(fileURLToPath(import.meta.url));
  return resolve(currentDir, '..', '..');
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validateManifestShape(value: unknown): AetherManifest {
  if (!isPlainRecord(value)) {
    throw new ProcessError(
      EXIT_CODES.OPERATIONAL_FAILURE,
      'OPERATIONAL_FAILURE',
      'manifest.yaml inválido: conteúdo raiz deve ser um objeto YAML.',
    );
  }

  if (
    !isNonEmptyString(value['name']) ||
    !isNonEmptyString(value['cli_version']) ||
    !isPlainRecord(value['runtime']) ||
    !isNonEmptyString(value['runtime']['node_min']) ||
    !Array.isArray(value['contracts']) ||
    value['contracts'].length === 0
  ) {
    throw new ProcessError(
      EXIT_CODES.OPERATIONAL_FAILURE,
      'OPERATIONAL_FAILURE',
      'manifest.yaml inválido: campos obrigatórios ausentes (name, cli_version, runtime.node_min, contracts).',
    );
  }

  for (const item of value['contracts']) {
    if (
      !isPlainRecord(item) ||
      !isNonEmptyString(item['id']) ||
      !isNonEmptyString(item['file']) ||
      !isNonEmptyString(item['producer']) ||
      !isNonEmptyString(item['consumer'])
    ) {
      throw new ProcessError(
        EXIT_CODES.OPERATIONAL_FAILURE,
        'OPERATIONAL_FAILURE',
        'manifest.yaml inválido: entrada em contracts deve conter id, file, producer e consumer não vazios.',
      );
    }
  }

  return value as unknown as AetherManifest;
}

const WINDOWS_DRIVE_RE = /^[A-Za-z]:[\\/]/;
const WINDOWS_UNC_RE = /^\\\\/;

export function assertPathWithinRoot(
  rootDir: string,
  targetRelPath: string,
  label: string,
): string {
  if (WINDOWS_UNC_RE.test(targetRelPath)) {
    throw new ProcessError(
      EXIT_CODES.OPERATIONAL_FAILURE,
      'OPERATIONAL_FAILURE',
      `Caminho de ${label} fora do diretório raiz permitido: ${targetRelPath}`,
    );
  }
  if (WINDOWS_DRIVE_RE.test(targetRelPath)) {
    const winRoot = win32.resolve(rootDir);
    const winFull = win32.resolve(winRoot, targetRelPath);
    const winRel = win32.relative(winRoot, winFull);
    if (
      !WINDOWS_DRIVE_RE.test(rootDir) ||
      win32.isAbsolute(winRel) ||
      winRel.startsWith('..') ||
      win32.resolve(winRoot, winRel) !== winFull
    ) {
      throw new ProcessError(
        EXIT_CODES.OPERATIONAL_FAILURE,
        'OPERATIONAL_FAILURE',
        `Caminho de ${label} fora do diretório raiz permitido: ${targetRelPath}`,
      );
    }
  }
  const resolvedRoot = resolve(rootDir);
  const fullPath = resolve(resolvedRoot, targetRelPath);
  const rel = relative(resolvedRoot, fullPath);
  if (isAbsolute(rel) || rel.startsWith('..') || resolve(resolvedRoot, rel) !== fullPath) {
    throw new ProcessError(
      EXIT_CODES.OPERATIONAL_FAILURE,
      'OPERATIONAL_FAILURE',
      `Caminho de ${label} fora do diretório raiz permitido: ${targetRelPath}`,
    );
  }
  return fullPath;
}

export function validateManifestForDescribe(manifest: AetherManifest): void {
  const raw = manifest as unknown as Record<string, unknown>;
  const runtime = isPlainRecord(raw['runtime']) ? raw['runtime'] : undefined;
  const commands = isPlainRecord(raw['commands']) ? raw['commands'] : undefined;
  const exitCodes = isPlainRecord(raw['exit_codes']) ? raw['exit_codes'] : undefined;

  if (
    !isNonEmptyString(raw['ecosystem']) ||
    !isNonEmptyString(raw['contract_standard']) ||
    !isNonEmptyString(raw['json_schema_draft']) ||
    !runtime ||
    !isNonEmptyString(runtime['sqlite_driver']) ||
    !isNonEmptyString(runtime['determinism']) ||
    !commands ||
    !Array.isArray(commands['active_r0']) ||
    !Array.isArray(commands['planned']) ||
    !exitCodes
  ) {
    throw new ProcessError(
      EXIT_CODES.OPERATIONAL_FAILURE,
      'OPERATIONAL_FAILURE',
      'manifest.yaml inválido para describe: campos obrigatórios ausentes (ecosystem, contract_standard, json_schema_draft, runtime, commands, exit_codes).',
    );
  }
}

export function loadManifest(rootDir: string = resolvePackageRoot()): AetherManifest {
  const manifestPath = resolve(rootDir, 'manifest.yaml');
  let raw: string;
  try {
    raw = readFileSync(manifestPath, 'utf8');
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    throw new ProcessError(
      EXIT_CODES.OPERATIONAL_FAILURE,
      'OPERATIONAL_FAILURE',
      `Falha ao ler manifest.yaml em ${manifestPath}: ${message}`,
    );
  }

  let parsed: unknown;
  try {
    parsed = parseYaml(raw) as unknown;
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    throw new ProcessError(
      EXIT_CODES.OPERATIONAL_FAILURE,
      'OPERATIONAL_FAILURE',
      `Falha ao fazer parse de manifest.yaml: ${message}`,
    );
  }

  return validateManifestShape(parsed);
}

export class SchemaRegistry {
  private readonly byId: Map<string, SchemaEntry>;
  private readonly ordered: readonly SchemaEntry[];

  constructor(entries: readonly SchemaEntry[]) {
    this.byId = new Map<string, SchemaEntry>();
    const list: SchemaEntry[] = [];
    for (const entry of entries) {
      if (this.byId.has(entry.id)) {
        throw new ProcessError(
          EXIT_CODES.OPERATIONAL_FAILURE,
          'OPERATIONAL_FAILURE',
          `Schema ID duplicado no registry: ${entry.id}`,
        );
      }
      this.byId.set(entry.id, entry);
      list.push(entry);
    }
    this.ordered = list;
  }

  get(id: string): SchemaEntry | undefined {
    return this.byId.get(id);
  }

  list(): readonly SchemaEntry[] {
    return this.ordered;
  }
}

export function loadSchemaRegistry(
  rootDir: string = resolvePackageRoot(),
  preloadedManifest?: AetherManifest,
): SchemaRegistry {
  const resolvedRoot = resolve(rootDir);
  const manifest = preloadedManifest ?? loadManifest(resolvedRoot);
  const contracts = [...manifest.contracts].sort((a, b) => {
    if (a.id === 'r05.Envelope/v1') return -1;
    if (b.id === 'r05.Envelope/v1') return 1;
    return compareCodeUnits(a.id, b.id);
  });

  const entries: SchemaEntry[] = contracts.map((item) => {
    const fullPath = assertPathWithinRoot(resolvedRoot, item.file, 'schema');
    let raw: string;
    try {
      raw = readFileSync(fullPath, 'utf8');
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      throw new ProcessError(
        EXIT_CODES.OPERATIONAL_FAILURE,
        'OPERATIONAL_FAILURE',
        `Falha ao ler schema ${item.id} em ${fullPath}: ${message}`,
      );
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw) as unknown;
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      throw new ProcessError(
        EXIT_CODES.OPERATIONAL_FAILURE,
        'OPERATIONAL_FAILURE',
        `Schema JSON inválido para ${item.id}: ${message}`,
      );
    }

    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new ProcessError(
        EXIT_CODES.OPERATIONAL_FAILURE,
        'OPERATIONAL_FAILURE',
        `Schema ${item.id} deve ser um objeto JSON.`,
      );
    }

    const schemaObj = parsed as Record<string, unknown>;
    const $id = typeof schemaObj['$id'] === 'string' ? schemaObj['$id'] : '';
    if ($id.length === 0) {
      throw new ProcessError(
        EXIT_CODES.OPERATIONAL_FAILURE,
        'OPERATIONAL_FAILURE',
        `Schema ${item.id} não declara $id válido.`,
      );
    }

    return {
      id: item.id,
      $id,
      file: item.file,
      producer: item.producer,
      consumer: item.consumer,
      schema: schemaObj,
    };
  });

  return new SchemaRegistry(entries);
}
