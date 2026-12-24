import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { EXIT_CODES, ProcessError } from '../../contracts/exit-codes.js';
import {
  assertContainedRealPath,
  assertNoSymlinkAncestors,
  assertNotUncPath,
} from '../../contracts/path-safety.js';
import { safeErrorMessage } from '../../contracts/safe-error.js';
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
export const MAX_FIXTURE_FILES = 100;
export const MAX_TOTAL_FIXTURE_BYTES = 20 * 1024 * 1024;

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

export interface LoadJsonFilesOptions {
  readonly maxFileBytes?: number;
  readonly maxFiles?: number;
  readonly maxTotalBytes?: number;
}

function assertRealPathInsideDir(realDir: string, fullPath: string, label: string): string {
  const realTarget = realpathSync(fullPath);
  const rel = relative(realDir, realTarget);
  if (isAbsolute(rel) || rel === '..' || rel.startsWith('../') || rel.startsWith('..\\')) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      `Caminho de ${label} escapa do diretório permitido via link/traversal.`,
    );
  }
  return realTarget;
}

export interface JsonDirectory {
  readonly realDir: string;
  /** `*.json` names in code unit order. */
  readonly names: readonly string[];
}

/** Null when the directory does not exist; throws when it cannot be trusted or listed. */
export function listJsonDirectory(dir: string): JsonDirectory | null {
  if (!existsSync(dir)) {
    return null;
  }
  let dirStat;
  let realDir: string;
  try {
    dirStat = lstatSync(dir);
    if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
      throw new ProcessError(
        EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
        'INVALID_SCHEMA_OR_ARGS',
        `Diretório de fixtures inválido ou symlink proibido: ${dir}`,
      );
    }
    realDir = realpathSync(dir);
  } catch (err: unknown) {
    if (err instanceof ProcessError) throw err;
    const msg = err instanceof Error ? err.message : String(err);
    throw new ProcessError(
      EXIT_CODES.OPERATIONAL_FAILURE,
      'OPERATIONAL_FAILURE',
      `Erro ao inspecionar diretório de fixtures ${dir}: ${msg}`,
    );
  }

  try {
    const names = readdirSync(dir)
      .filter((entry) => entry.endsWith('.json'))
      .sort(compareCodeUnits);
    return { realDir, names };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new ProcessError(
      EXIT_CODES.OPERATIONAL_FAILURE,
      'OPERATIONAL_FAILURE',
      `Erro ao listar diretório de fixtures ${dir}: ${msg}`,
    );
  }
}

export interface JsonReadPolicy {
  readonly maxFileBytes: number;
  readonly maxTotalBytes: number;
  /** One file failed a guard: throw to refuse the whole directory, return to skip the file. */
  readonly reject: (file: string, error: ProcessError) => void;
  /** Asked before each file; false leaves it and the following ones unread. */
  readonly more?: (index: number) => boolean;
}

/** The one reader of a JSON directory: same guards for every caller, the policy decides the outcome. */
export function readJsonDirectory(
  dir: string,
  directory: JsonDirectory,
  policy: JsonReadPolicy,
): readonly LoadedFixtureFile[] {
  const { maxFileBytes, maxTotalBytes } = policy;
  const loaded: LoadedFixtureFile[] = [];
  let totalBytes = 0;
  for (const [index, file] of directory.names.entries()) {
    if (policy.more && !policy.more(index)) break;
    try {
      const fullPath = join(dir, file);
      let stats;
      let safePath: string;
      try {
        stats = lstatSync(fullPath);
        if (stats.isSymbolicLink()) {
          throw new ProcessError(
            EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
            'INVALID_SCHEMA_OR_ARGS',
            `Symlink proibido no diretório de fixtures: ${file}`,
          );
        }
        if (!stats.isFile()) continue;
        safePath = assertRealPathInsideDir(directory.realDir, fullPath, `fixture "${file}"`);
      } catch (err: unknown) {
        if (err instanceof ProcessError) throw err;
        const msg = err instanceof Error ? err.message : String(err);
        throw new ProcessError(
          EXIT_CODES.OPERATIONAL_FAILURE,
          'OPERATIONAL_FAILURE',
          `Erro ao inspecionar fixture ${fullPath}: ${msg}`,
        );
      }
      if (stats.size > maxFileBytes) {
        throw new ProcessError(
          EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
          'INVALID_SCHEMA_OR_ARGS',
          `Fixture excede o limite máximo permitido (${stats.size} > ${maxFileBytes} bytes): ${file}`,
          [{ file, size_bytes: stats.size, max_bytes: maxFileBytes }],
        );
      }
      if (totalBytes + stats.size > maxTotalBytes) {
        const total = totalBytes + stats.size;
        throw new ProcessError(
          EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
          'INVALID_SCHEMA_OR_ARGS',
          `Tamanho agregado de fixtures excede o limite máximo (${total} > ${maxTotalBytes} bytes).`,
          [{ total_bytes: total, max_total_bytes: maxTotalBytes }],
        );
      }
      totalBytes += stats.size;
      let raw: string;
      try {
        raw = readFileSync(safePath, 'utf8');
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
        throw new ProcessError(
          EXIT_CODES.OPERATIONAL_FAILURE,
          'OPERATIONAL_FAILURE',
          `Fixture JSON malformada em ${fullPath}: ${safeErrorMessage(err)}`,
        );
      }
      if (isRecord(parsed)) {
        loaded.push({ file, payload: parsed });
      }
    } catch (err: unknown) {
      if (!(err instanceof ProcessError)) throw err;
      policy.reject(file, err);
    }
  }
  return loaded;
}

export function loadJsonFiles(
  dir: string,
  maxFileBytes: number = MAX_CANDIDATE_FILE_BYTES,
  options: Omit<LoadJsonFilesOptions, 'maxFileBytes'> = {},
): readonly LoadedFixtureFile[] {
  const directory = listJsonDirectory(dir);
  if (directory === null) return [];
  const maxFiles = options.maxFiles ?? MAX_FIXTURE_FILES;
  const count = directory.names.length;
  if (count > maxFiles) {
    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      `Diretório de fixtures excede o limite máximo de arquivos (${count} > ${maxFiles}).`,
      [{ file_count: count, max_files: maxFiles }],
    );
  }
  return readJsonDirectory(dir, directory, {
    maxFileBytes,
    maxTotalBytes: options.maxTotalBytes ?? MAX_TOTAL_FIXTURE_BYTES,
    reject: (_file, error) => {
      throw error;
    },
  });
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

interface FixtureDiscoverySpec {
  readonly providerName: string;
  readonly schemaId: string;
  readonly required: boolean;
  readonly unavailable: boolean;
  readonly fixturesDir: string;
  readonly validator: ContractValidator;
  readonly loadFiles: (() => readonly LoadedFixtureFile[]) | undefined;
  readonly mapPayload: (file: string, payload: Record<string, unknown>) => ProviderArtifact;
}

function runFixtureDiscovery(
  spec: FixtureDiscoverySpec,
  query: ProviderQuery,
): ProviderDiscoveryResult {
  if (spec.unavailable) {
    const label = spec.required ? 'obrigatório' : 'opcional';
    throw new ProviderUnavailableError(
      spec.providerName,
      spec.required,
      `Provider ${label} "${spec.providerName}" indisponível.`,
    );
  }

  const artifacts: ProviderArtifact[] = [];
  const files = spec.loadFiles ? spec.loadFiles() : loadJsonFiles(spec.fixturesDir);
  for (const { file, payload } of files) {
    if (payload['schema'] !== spec.schemaId) continue;
    const result = spec.validator.validate(spec.schemaId, payload);
    if (!result.valid) {
      throw new ProcessError(
        EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
        'INVALID_SCHEMA_OR_ARGS',
        `Fixture ${spec.schemaId} inválida (${file}).`,
        result.errors.map((e) => ({
          instancePath: e.instancePath,
          keyword: e.keyword,
          message: e.message,
        })),
      );
    }
    artifacts.push(spec.mapPayload(file, payload));
  }

  return filterArtifactsByScope(artifacts, query);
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
    return runFixtureDiscovery(
      {
        providerName: this.name,
        schemaId: 'themis.TaskHandoff/v3',
        required: this.required,
        unavailable: this.unavailable,
        fixturesDir: this.fixturesDir,
        validator: this.validator,
        loadFiles: this.loadFiles,
        mapPayload: (_file, payload) => {
          const taskId = asNonEmptyString(payload['task_id'], 'task_id');
          const revision = asNonEmptyString(payload['revision'], 'revision');
          const digest = asNonEmptyString(payload['digest'], 'digest');
          return {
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
          };
        },
      },
      query,
    );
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
    return runFixtureDiscovery(
      {
        providerName: this.name,
        schemaId: 'metis.Contribution/v1',
        required: this.required,
        unavailable: this.unavailable,
        fixturesDir: this.fixturesDir,
        validator: this.validator,
        loadFiles: this.loadFiles,
        mapPayload: (_file, payload) => {
          const contributionId = asNonEmptyString(payload['contribution_id'], 'contribution_id');
          const origin = asNonEmptyString(payload['origin'], 'origin');
          const revision = asNonEmptyString(payload['revision'], 'revision');
          const digest = asNonEmptyString(payload['digest'], 'digest');
          const rawValidity = payload['validity'];
          const validity: ContributionValidity =
            rawValidity === 'current' || rawValidity === 'stale' || rawValidity === 'revoked'
              ? rawValidity
              : 'stale';
          return {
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
          };
        },
      },
      query,
    );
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
    return runFixtureDiscovery(
      {
        providerName: this.name,
        schemaId: 'logos.OntologyProjection/v1',
        required: this.required,
        unavailable: this.unavailable,
        fixturesDir: this.fixturesDir,
        validator: this.validator,
        loadFiles: this.loadFiles,
        mapPayload: (_file, payload) => {
          const projectionId = asNonEmptyString(payload['projection_id'], 'projection_id');
          const revision = asNonEmptyString(payload['revision'], 'revision');
          const digest = asNonEmptyString(payload['digest'], 'digest');
          const approvedContractRef = asNonEmptyString(
            payload['approved_contract_ref'],
            'approved_contract_ref',
          );
          const observedStatus = payload['observed_state_status'];
          const layer: ContextLayer = observedStatus === 'aligned' ? 'L1' : 'L2';
          return {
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
          };
        },
      },
      query,
    );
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

    // BL-R2-06: valida UNC, ancestrais symlink/junction e contenção realpath antes da leitura.
    assertNotUncPath(this.candidatesPath, 'candidates');
    const fullPath = resolve(this.candidatesPath);
    assertNoSymlinkAncestors(fullPath, 'candidates', EXIT_CODES.INVALID_SCHEMA_OR_ARGS);
    let stats;
    try {
      stats = lstatSync(fullPath);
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

    if (stats.isSymbolicLink() || !stats.isFile() || stats.size > MAX_CANDIDATE_FILE_BYTES) {
      throw new ProcessError(
        EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
        'INVALID_SCHEMA_OR_ARGS',
        `Arquivo de candidatos inválido, symlink proibido ou acima do limite (${MAX_CANDIDATE_FILE_BYTES} bytes).`,
      );
    }

    const parentReal = realpathSync(dirname(fullPath));
    const safePath = assertContainedRealPath(
      parentReal,
      fullPath,
      'candidates',
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
    );

    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(safePath, 'utf8')) as unknown;
    } catch (err: unknown) {
      throw new ProcessError(
        EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
        'INVALID_SCHEMA_OR_ARGS',
        `JSON malformado em arquivo de candidatos: ${safeErrorMessage(err)}`,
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

      // GAP-10 / BL-R1-04: candidatos externos são sempre untrusted_data: true (espelhado em content quando plain object).
      const rawContent = entry['content'];
      const content = isRecord(rawContent)
        ? { ...rawContent, untrusted_data: true }
        : (rawContent ?? {});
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
        content,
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
