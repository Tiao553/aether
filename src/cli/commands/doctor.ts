import { DatabaseSync } from 'node:sqlite';
import { EXIT_CODES, ProcessError } from '../../contracts/exit-codes.js';
import { loadManifest, loadSchemaRegistry, resolvePackageRoot } from '../../contracts/registry.js';

const DRAFT_2020_12 = 'https://json-schema.org/draft/2020-12/schema';

export interface DoctorOptions {
  readonly strictCompile?: boolean;
  readonly nodeVersion?: string;
}

export interface SqliteProbeResult {
  readonly driver: 'node:sqlite';
  readonly version: string;
  readonly fts5: boolean;
}

export interface DoctorReport {
  readonly schema: 'aether.DoctorReport/v1';
  readonly status: 'ok';
  readonly cli_version: string;
  readonly node_version: string;
  readonly node_min: string;
  readonly node_version_supported: boolean;
  readonly platform: NodeJS.Platform;
  readonly arch: string;
  readonly determinism: string;
  readonly sqlite: SqliteProbeResult;
  readonly contracts: {
    readonly loaded: number;
    readonly draft_2020_12_verified: boolean;
    readonly strict_compiled: boolean;
    readonly ids: readonly string[];
  };
}

function parseSemverTuple(version: string): readonly [number, number, number] | undefined {
  const cleaned = version.trim().replace(/^v/i, '');
  const match = /^(\d+)\.(\d+)\.(\d+)/.exec(cleaned);
  if (!match) return undefined;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

export function isNodeVersionSupported(currentVersion: string, minVersion: string): boolean {
  const cur = parseSemverTuple(currentVersion);
  const min = parseSemverTuple(minVersion);
  if (!cur || !min) return false;
  if (cur[0] !== min[0]) return cur[0] > min[0];
  if (cur[1] !== min[1]) return cur[1] > min[1];
  return cur[2] >= min[2];
}

function probeSqlite(): SqliteProbeResult {
  const db = new DatabaseSync(':memory:', {
    enableForeignKeyConstraints: true,
    defensive: true,
    allowUnknownNamedParameters: false,
  });
  try {
    const versionRow = db.prepare('SELECT sqlite_version() AS version').get() as
      | { readonly version?: unknown }
      | undefined;
    const version =
      versionRow && typeof versionRow.version === 'string' ? versionRow.version : 'UNKNOWN';

    db.exec("CREATE VIRTUAL TABLE _aether_probe USING fts5(content); INSERT INTO _aether_probe VALUES ('aether ok');");
    const matches = db
      .prepare("SELECT content FROM _aether_probe WHERE _aether_probe MATCH 'aether'")
      .all();

    return {
      driver: 'node:sqlite',
      version,
      fts5: matches.length === 1,
    };
  } finally {
    db.close();
  }
}

export async function runDoctor(
  rootDir: string = resolvePackageRoot(),
  options: DoctorOptions = {},
): Promise<DoctorReport> {
  const manifest = loadManifest(rootDir);
  const currentNode = options.nodeVersion ?? process.versions.node;
  const nodeSupported = isNodeVersionSupported(currentNode, manifest.runtime.node_min);
  if (!nodeSupported) {
    throw new ProcessError(
      EXIT_CODES.OPERATIONAL_FAILURE,
      'OPERATIONAL_FAILURE',
      `Versão do Node.js incompatível: atual ${currentNode}, mínima exigida ${manifest.runtime.node_min}.`,
      [{ current: currentNode, required_min: manifest.runtime.node_min }],
    );
  }

  const registry = loadSchemaRegistry(rootDir, manifest);
  const entries = registry.list();
  const draft2020Verified =
    entries.length > 0 &&
    entries.every(
      (entry) => entry.schema['$schema'] === DRAFT_2020_12 && entry.$id.length > 0,
    );

  let strictCompiled = false;
  if (options.strictCompile === true) {
    const { ContractValidator } = await import('../../contracts/validator.js');
    new ContractValidator(registry);
    strictCompiled = true;
  }

  const sqlite = probeSqlite();
  if (!draft2020Verified || !sqlite.fts5) {
    throw new ProcessError(
      EXIT_CODES.OPERATIONAL_FAILURE,
      'OPERATIONAL_FAILURE',
      'Falha na verificação de saúde: schemas Draft 2020-12 ou suporte FTS5 indisponíveis.',
      [{ draft_2020_12_verified: draft2020Verified, sqlite_fts5: sqlite.fts5 }],
    );
  }

  const normalizedNodeVersion = currentNode.startsWith('v') ? currentNode : `v${currentNode}`;

  return {
    schema: 'aether.DoctorReport/v1',
    status: 'ok',
    cli_version: manifest.cli_version,
    node_version: normalizedNodeVersion,
    node_min: manifest.runtime.node_min,
    node_version_supported: true,
    platform: process.platform,
    arch: process.arch,
    determinism: manifest.runtime.determinism,
    sqlite,
    contracts: {
      loaded: entries.length,
      draft_2020_12_verified: draft2020Verified,
      strict_compiled: strictCompiled,
      ids: entries.map((entry) => entry.id),
    },
  };
}
