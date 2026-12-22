import { DatabaseSync } from 'node:sqlite';

export interface SqliteProbeResult {
  readonly driver: 'node:sqlite';
  readonly version: string;
  readonly fts5: boolean;
}

export function probeSqliteRuntime(): SqliteProbeResult {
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

    db.exec(
      "CREATE VIRTUAL TABLE _aether_probe USING fts5(content); INSERT INTO _aether_probe VALUES ('aether ok');",
    );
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
