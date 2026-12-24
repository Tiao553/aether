import { EXIT_CODE_METADATA, type ExitCodeDescriptor } from '../../contracts/exit-codes.js';
import {
  loadManifest,
  loadSchemaRegistry,
  resolvePackageRoot,
  validateManifestForDescribe,
  type ManifestCommandEntry,
} from '../../contracts/registry.js';

export interface DescribeReport {
  readonly schema: 'aether.DescribeReport/v1';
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
  readonly contracts: readonly {
    readonly id: string;
    readonly file: string;
    readonly producer: string;
    readonly consumer: string;
  }[];
  readonly exit_codes: readonly ExitCodeDescriptor[];
}

export function runDescribe(rootDir: string = resolvePackageRoot()): DescribeReport {
  const manifest = loadManifest(rootDir);
  validateManifestForDescribe(manifest);
  const registry = loadSchemaRegistry(rootDir, manifest);

  return {
    schema: 'aether.DescribeReport/v1',
    name: manifest.name,
    cli_version: manifest.cli_version,
    ecosystem: manifest.ecosystem,
    contract_standard: manifest.contract_standard,
    json_schema_draft: manifest.json_schema_draft,
    runtime: manifest.runtime,
    commands: manifest.commands,
    contracts: registry.list().map((entry) => ({
      id: entry.id,
      file: entry.file,
      producer: entry.producer,
      consumer: entry.consumer,
    })),
    exit_codes: EXIT_CODE_METADATA,
  };
}
