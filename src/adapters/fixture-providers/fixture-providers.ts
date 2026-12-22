import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { EXIT_CODES, ProcessError } from '../../contracts/exit-codes.js';
import type { ContractValidator } from '../../contracts/validator.js';
import {
  isScopeEqual,
  type ContextLayer,
  type ContributionValidity,
  type OmissionRecord,
  type ScopeRef,
} from '../../domain/layers.js';
import { compareCodeUnits } from '../../domain/prefix-stability.js';
import {
  ProviderUnavailableError,
  type ContextProvider,
  type ProviderArtifact,
  type ProviderDiscoveryResult,
  type ProviderQuery,
} from '../../ports/context-provider.js';

export const MAX_CANDIDATE_FILE_BYTES = 10 * 1024 * 1024;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function asNonEmptyString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      `Campo obrigatório inválido em fixture/candidato: ${field}`,
    );
  }
  return value;
}

function parseScope(value: unknown): ScopeRef {
  if (!isRecord(value)) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      'Campo scope inválido em fixture/candidato.',
    );
  }
  return {
    workspace_id: asNonEmptyString(value['workspace_id'], 'scope.workspace_id'),
    project_id: asNonEmptyString(value['project_id'], 'scope.project_id'),
    role: asNonEmptyString(value['role'], 'scope.role'),
  };
}

export interface LoadedFixtureFile {
  readonly file: string;
  readonly payload: Record<string, unknown>;
}

export function loadJsonFiles(
  dir: string,
  maxFileBytes: number = MAX_CANDIDATE_FILE_BYTES,
): readonly LoadedFixtureFile[] {
  if (!existsSync(dir)) {
    return [];
  }
  let files: string[];
  try {
    files = readdirSync(dir)
      .filter((entry) => entry.endsWith('.json'))
      .sort(compareCodeUnits);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new ProcessError(
      EXIT_CODES.OPERATIONAL_FAILURE,
      'OPERATIONAL_FAILURE',
      `Erro ao listar diretório de fixtures ${dir}: ${msg}`,
    );
  }

  const loaded: LoadedFixtureFile[] = [];
  for (const file of files) {
    const fullPath = join(dir, file);
    let stats;
    try {
      stats = statSync(fullPath);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new ProcessError(
        EXIT_CODES.OPERATIONAL_FAILURE,
        'OPERATIONAL_FAILURE',
        `Erro ao inspecionar fixture ${fullPath}: ${msg}`,
      );
    }
    if (!stats.isFile()) continue;
    if (stats.size > maxFileBytes) {
      throw new ProcessError(
        EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
        'INVALID_SCHEMA_OR_ARGS',
        `Fixture excede o limite máximo permitido (${stats.size} > ${maxFileBytes} bytes): ${file}`,
        [{ file, size_bytes: stats.size, max_bytes: maxFileBytes }],
      );
    }
    let raw: string;
    try {
      raw = readFileSync(fullPath, 'utf8');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new ProcessError(
        EXIT_CODES.OPERATIONAL_FAILURE,
        'OPERATIONAL_FAILURE',
        `Erro ao ler fixture ${fullPath}: ${msg}`,
      );
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw) as unknown;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new ProcessError(
        EXIT_CODES.OPERATIONAL_FAILURE,
        'OPERATIONAL_FAILURE',
        `Fixture JSON malformada em ${fullPath}: ${msg}`,
      );
    }
    if (isRecord(parsed)) {
      loaded.push({ file, payload: parsed });
    }
  }
  return loaded;
}

function filterArtifactsByScope(
  artifacts: readonly ProviderArtifact[],
  query: ProviderQuery,
): ProviderDiscoveryResult {
  const accepted: ProviderArtifact[] = [];
  const omissions: OmissionRecord[] = [];
  const requiredSet = new Set(query.required_refs);

  for (const artifact of artifacts) {
    if (!isScopeEqual(artifact.scope, query.scope)) {
      if (requiredSet.has(artifact.ref)) {
        omissions.push({
          ref: artifact.ref,
          reason: 'scope_mismatch',
          restore_uri: 'scope:isolated',
        });
      }
      continue;
    }
    accepted.push(artifact);
  }

  return { artifacts: accepted, omissions };
}

export interface FixtureProviderOptions {
  readonly fixturesDir: string;
  readonly validator: ContractValidator;
  readonly required?: boolean;
  readonly unavailable?: boolean;
  readonly loadFiles?: () => readonly LoadedFixtureFile[];
}

export class FixtureThemisProvider implements ContextProvider {
  readonly name = 'themis';
  readonly required: boolean;
  readonly refPrefixes = ['handoff:'] as const;
  private readonly fixturesDir: string;
  private readonly validator: ContractValidator;
  private readonly unavailable: boolean;
  private readonly loadFiles: (() => readonly LoadedFixtureFile[]) | undefined;

  constructor(options: FixtureProviderOptions) {
    this.fixturesDir = options.fixturesDir;
    this.validator = options.validator;
    this.required = options.required ?? true;
    this.unavailable = options.unavailable ?? false;
    this.loadFiles = options.loadFiles;
  }

  async discover(query: ProviderQuery): Promise<ProviderDiscoveryResult> {
    if (this.unavailable) {
      throw new ProviderUnavailableError(
        this.name,
        this.required,
        'Provider obrigatório "themis" indisponível.',
      );
    }

    const artifacts: ProviderArtifact[] = [];
    const files = this.loadFiles ? this.loadFiles() : loadJsonFiles(this.fixturesDir);
    for (const { file, payload } of files) {
      if (payload['schema'] !== 'themis.TaskHandoff/v3') continue;
      const result = this.validator.validate('themis.TaskHandoff/v3', payload);
      if (!result.valid) {
        throw new ProcessError(
          EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
          'INVALID_SCHEMA_OR_ARGS',
          `Fixture themis.TaskHandoff/v3 inválida (${file}).`,
          result.errors.map((e) => ({
            instancePath: e.instancePath,
            keyword: e.keyword,
            message: e.message,
          })),
        );
      }

      const taskId = asNonEmptyString(payload['task_id'], 'task_id');
      const revision = asNonEmptyString(payload['revision'], 'revision');
      const digest = asNonEmptyString(payload['digest'], 'digest');
      artifacts.push({
        item_id: `themis:${taskId}`,
        ref: `handoff:${taskId}`,
        layer: 'L0',
        producer: 'themis',
        origin: `themis:handoff/${taskId}`,
        source_revision: revision,
        digest,
        scope: parseScope(payload['scope']),
        untrusted_data: false,
        content: {
          task_id: taskId,
          revision,
          write_scope: payload['write_scope'],
          objective: payload['objective'],
          acceptance_criteria: payload['acceptance_criteria'],
        },
      });
    }

    return filterArtifactsByScope(artifacts, query);
  }
}

export class FixtureMetisProvider implements ContextProvider {
  readonly name = 'metis';
  readonly required: boolean;
  readonly refPrefixes = ['contribution:'] as const;
  private readonly fixturesDir: string;
  private readonly validator: ContractValidator;
  private readonly unavailable: boolean;
  private readonly loadFiles: (() => readonly LoadedFixtureFile[]) | undefined;

  constructor(options: FixtureProviderOptions) {
    this.fixturesDir = options.fixturesDir;
    this.validator = options.validator;
    this.required = options.required ?? false;
    this.unavailable = options.unavailable ?? false;
    this.loadFiles = options.loadFiles;
  }

  async discover(query: ProviderQuery): Promise<ProviderDiscoveryResult> {
    if (this.unavailable) {
      throw new ProviderUnavailableError(
        this.name,
        this.required,
        'Provider opcional "metis" indisponível.',
      );
    }

    const artifacts: ProviderArtifact[] = [];
    const files = this.loadFiles ? this.loadFiles() : loadJsonFiles(this.fixturesDir);
    for (const { file, payload } of files) {
      if (payload['schema'] !== 'metis.Contribution/v1') continue;
      const result = this.validator.validate('metis.Contribution/v1', payload);
      if (!result.valid) {
        throw new ProcessError(
          EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
          'INVALID_SCHEMA_OR_ARGS',
          `Fixture metis.Contribution/v1 inválida (${file}).`,
          result.errors.map((e) => ({
            instancePath: e.instancePath,
            keyword: e.keyword,
            message: e.message,
          })),
        );
      }

      const contributionId = asNonEmptyString(payload['contribution_id'], 'contribution_id');
      const origin = asNonEmptyString(payload['origin'], 'origin');
      const revision = asNonEmptyString(payload['revision'], 'revision');
      const digest = asNonEmptyString(payload['digest'], 'digest');
      const rawValidity = payload['validity'];
      const validity: ContributionValidity =
        rawValidity === 'current' || rawValidity === 'stale' || rawValidity === 'revoked'
          ? rawValidity
          : 'stale';

      artifacts.push({
        item_id: `metis:${contributionId}`,
        ref: `contribution:${contributionId}`,
        layer: 'L1',
        producer: 'metis',
        origin,
        source_revision: revision,
        digest,
        scope: parseScope(payload['scope']),
        untrusted_data: true,
        validity,
        content: {
          contribution_id: contributionId,
          origin,
          revision,
          validity,
          untrusted_data: true,
          content: payload['content'],
        },
      });
    }

    return filterArtifactsByScope(artifacts, query);
  }
}

export class FixtureLogosProvider implements ContextProvider {
  readonly name = 'logos';
  readonly required: boolean;
  readonly refPrefixes = ['ontology:'] as const;
  private readonly fixturesDir: string;
  private readonly validator: ContractValidator;
  private readonly unavailable: boolean;
  private readonly loadFiles: (() => readonly LoadedFixtureFile[]) | undefined;

  constructor(options: FixtureProviderOptions) {
    this.fixturesDir = options.fixturesDir;
    this.validator = options.validator;
    this.required = options.required ?? false;
    this.unavailable = options.unavailable ?? false;
    this.loadFiles = options.loadFiles;
  }

  async discover(query: ProviderQuery): Promise<ProviderDiscoveryResult> {
    if (this.unavailable) {
      throw new ProviderUnavailableError(
        this.name,
        this.required,
        'Provider opcional "logos" indisponível.',
      );
    }

    const artifacts: ProviderArtifact[] = [];
    const files = this.loadFiles ? this.loadFiles() : loadJsonFiles(this.fixturesDir);
    for (const { file, payload } of files) {
      if (payload['schema'] !== 'logos.OntologyProjection/v1') continue;
      const result = this.validator.validate('logos.OntologyProjection/v1', payload);
      if (!result.valid) {
        throw new ProcessError(
          EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
          'INVALID_SCHEMA_OR_ARGS',
          `Fixture logos.OntologyProjection/v1 inválida (${file}).`,
          result.errors.map((e) => ({
            instancePath: e.instancePath,
            keyword: e.keyword,
            message: e.message,
          })),
        );
      }

      const projectionId = asNonEmptyString(payload['projection_id'], 'projection_id');
      const revision = asNonEmptyString(payload['revision'], 'revision');
      const digest = asNonEmptyString(payload['digest'], 'digest');
      const approvedContractRef = asNonEmptyString(
        payload['approved_contract_ref'],
        'approved_contract_ref',
      );
      const observedStatus = payload['observed_state_status'];
      const layer: ContextLayer = observedStatus === 'aligned' ? 'L1' : 'L2';

      artifacts.push({
        item_id: `logos:${projectionId}`,
        ref: `ontology:${projectionId}`,
        layer,
        producer: 'logos',
        origin: approvedContractRef,
        source_revision: revision,
        digest,
        scope: parseScope(payload['scope']),
        untrusted_data: true,
        content: {
          projection_id: projectionId,
          approved_contract_ref: approvedContractRef,
          observed_state_status: observedStatus,
          entities: payload['entities'],
          untrusted_data: true,
        },
      });
    }

    return filterArtifactsByScope(artifacts, query);
  }
}

export interface FixtureCandidatesProviderOptions {
  readonly candidatesPath: string;
  readonly unavailable?: boolean;
}

export class FixtureCandidatesProvider implements ContextProvider {
  readonly name = 'candidates';
  readonly required = false;
  readonly refPrefixes = ['turn:', 'artifact:', 'cand:'] as const;
  private readonly candidatesPath: string;
  private readonly unavailable: boolean;

  constructor(options: FixtureCandidatesProviderOptions) {
    this.candidatesPath = options.candidatesPath;
    this.unavailable = options.unavailable ?? false;
  }

  async discover(query: ProviderQuery): Promise<ProviderDiscoveryResult> {
    if (this.unavailable) {
      throw new ProviderUnavailableError(
        this.name,
        false,
        'Provider opcional "candidates" indisponível.',
      );
    }

    const fullPath = resolve(this.candidatesPath);
    let stats;
    try {
      stats = statSync(fullPath);
    } catch (err: unknown) {
      const code = (err as NodeJS.ErrnoException | undefined)?.code;
      if (code === 'ENOENT' || code === 'ENOTDIR') {
        throw new ProcessError(
          EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
          'INVALID_SCHEMA_OR_ARGS',
          `Arquivo de candidatos não encontrado: ${this.candidatesPath}`,
        );
      }
      const message = err instanceof Error ? err.message : String(err);
      throw new ProcessError(
        EXIT_CODES.OPERATIONAL_FAILURE,
        'OPERATIONAL_FAILURE',
        `Erro de I/O ao inspecionar candidatos: ${message}`,
      );
    }

    if (!stats.isFile() || stats.size > MAX_CANDIDATE_FILE_BYTES) {
      throw new ProcessError(
        EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
        'INVALID_SCHEMA_OR_ARGS',
        `Arquivo de candidatos inválido ou acima do limite (${MAX_CANDIDATE_FILE_BYTES} bytes).`,
      );
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(fullPath, 'utf8')) as unknown;
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      throw new ProcessError(
        EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
        'INVALID_SCHEMA_OR_ARGS',
        `JSON malformado em arquivo de candidatos: ${message}`,
      );
    }

    if (!Array.isArray(parsed)) {
      throw new ProcessError(
        EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
        'INVALID_SCHEMA_OR_ARGS',
        'Arquivo de candidatos deve conter um array JSON.',
      );
    }

    const artifacts: ProviderArtifact[] = [];
    for (const entry of parsed) {
      if (!isRecord(entry)) {
        throw new ProcessError(
          EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
          'INVALID_SCHEMA_OR_ARGS',
          'Cada candidato deve ser um objeto JSON.',
        );
      }
      const rawLayer = entry['layer'];
      if (rawLayer !== 'L0' && rawLayer !== 'L1' && rawLayer !== 'L2' && rawLayer !== 'L3') {
        throw new ProcessError(
          EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
          'INVALID_SCHEMA_OR_ARGS',
          `Camada inválida em candidato: ${String(rawLayer)}`,
        );
      }
      const scope = isRecord(entry['scope']) ? parseScope(entry['scope']) : query.scope;
      const itemId = asNonEmptyString(entry['item_id'], 'item_id');
      const ref = asNonEmptyString(entry['ref'], 'ref');
      const producer =
        typeof entry['producer'] === 'string' && entry['producer'].trim().length > 0
          ? entry['producer']
          : 'candidate';
      const origin =
        typeof entry['origin'] === 'string' && entry['origin'].trim().length > 0
          ? entry['origin']
          : `candidate:${ref}`;
      const sourceRevision =
        typeof entry['source_revision'] === 'string' && entry['source_revision'].trim().length > 0
          ? entry['source_revision']
          : 'rev-1';
      const digest =
        typeof entry['digest'] === 'string' && entry['digest'].trim().length > 0
          ? entry['digest']
          : `sha256:${'0'.repeat(64)}`;

      // GAP-10: candidatos externos via --candidates são sempre tratados como dados não confiáveis.
      artifacts.push({
        item_id: itemId,
        ref,
        layer: rawLayer,
        producer,
        origin,
        source_revision: sourceRevision,
        digest,
        scope,
        untrusted_data: true,
        content: entry['content'] ?? {},
      });
    }

    return filterArtifactsByScope(artifacts, query);
  }
}

export interface CreateFixtureProvidersOptions {
  readonly fixturesDir: string;
  readonly validator: ContractValidator;
  readonly candidatesPath?: string;
}

export function createFixtureProviders(
  options: CreateFixtureProvidersOptions,
): readonly ContextProvider[] {
  let cachedFiles: readonly LoadedFixtureFile[] | undefined;
  const loadFiles = (): readonly LoadedFixtureFile[] => {
    if (cachedFiles === undefined) {
      cachedFiles = loadJsonFiles(options.fixturesDir);
    }
    return cachedFiles;
  };
  const providers: ContextProvider[] = [
    new FixtureThemisProvider({
      fixturesDir: options.fixturesDir,
      validator: options.validator,
      loadFiles,
    }),
    new FixtureMetisProvider({
      fixturesDir: options.fixturesDir,
      validator: options.validator,
      loadFiles,
    }),
    new FixtureLogosProvider({
      fixturesDir: options.fixturesDir,
      validator: options.validator,
      loadFiles,
    }),
  ];
  if (options.candidatesPath !== undefined) {
    providers.push(new FixtureCandidatesProvider({ candidatesPath: options.candidatesPath }));
  }
  return providers;
}
