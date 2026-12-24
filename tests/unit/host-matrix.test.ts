/**
 * AT-541: the capability matrix, the adapters, `provenVersions` and the versioned fixtures say the
 * same thing, and no cell is promoted without proof. AT-547: the guide and the runbook exist.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { loadHostAdapter } from '../../src/adapters/hosts/registry.js';
import { resolvePackageRoot } from '../../src/contracts/registry.js';
import { HOST_IDS, type HostAdapter, type HostId, type LogicalEvent } from '../../src/ports/host-bridge.js';

const ROOT = resolvePackageRoot();
const read = (...parts: string[]): string => readFileSync(join(ROOT, ...parts), 'utf8');
const MATRIX = read('design', 'CAPABILITY_MATRIX_HOSTS.md');
const FIXTURES = join(ROOT, 'tests', 'fixtures', 'hosts');

const HOST_NAMES: Readonly<Record<string, HostId>> = {
  'Claude Code': 'claude',
  Codex: 'codex',
  'Codex CLI': 'codex',
  Copilot: 'copilot',
  'GitHub Copilot CLI': 'copilot',
  Antigravity: 'antigravity',
  'Antigravity (`agy`)': 'antigravity',
};

/** Rows that state the capability an adapter declares for a logical event. */
const EVENT_ROWS: Readonly<Record<string, LogicalEvent>> = {
  'session.start': 'session.start',
  'pre.prompt': 'pre.prompt',
  'pre.tool (observação)': 'pre.tool',
  'post.tool (troca de saída)': 'post.tool',
  'post.tool (ponteiro)': 'post.tool',
  compaction: 'compaction',
  'pre.model': 'pre.model',
};

/**
 * Every cell that claims the model receives something or that a tool is stopped. Promoting a cell
 * means adding it here, with the fixture of the effect.
 */
const PROVEN_CELLS = [
  'session.start|claude|INJ',
  'session.start|codex|INJ',
  'session.start|copilot|INJ',
  'session.start|antigravity|INJ',
  'pre.prompt|claude|INJ',
  'pre.prompt|codex|INJ',
  'pre.prompt|copilot|INJ',
  'pre.prompt|antigravity|INJ',
  'pre.tool (bloqueio)|claude|TRF(block)',
  'pre.tool (bloqueio)|codex|TRF(block)',
  'pre.tool (bloqueio)|copilot|TRF(block)',
  'pre.tool (bloqueio)|antigravity|TRF(block)',
  'post.tool (troca de saída)|claude|TRF',
  'post.tool (ponteiro)|codex|INJ',
  'post.tool (troca de saída)|copilot|TRF',
  'post.tool (troca de saída)|antigravity|TRF',
  'post.tool (outras ferramentas)|copilot|INJ',
  'reinjeção após compactação|claude|INJ',
  'reinjeção após compactação|codex|INJ',
  'reinjeção após compactação|copilot|INJ',
];

interface Row {
  readonly capability: string;
  readonly host: HostId;
  readonly kind: string;
  readonly proof: string;
  readonly fixture: string | null;
}

const cells = (line: string): string[] => line.split('|').slice(1, -1).map((c) => c.trim());
const bare = (text: string): string => text.replace(/[`*[\]]/g, '');

function section(start: string, end: string): string[] {
  const from = MATRIX.indexOf(start);
  const to = MATRIX.indexOf(end);
  expect(from).toBeGreaterThanOrEqual(0);
  expect(to).toBeGreaterThan(from);
  return MATRIX.slice(from, to).split(/\r?\n/).filter((l) => l.startsWith('|'));
}

function capabilityRows(): Row[] {
  return section('## 2. Matriz', '## 3.')
    .map(cells)
    .filter((c) => HOST_NAMES[c[1] ?? ''] !== undefined)
    .map((c) => ({
      capability: bare(c[0]!),
      host: HOST_NAMES[c[1]!]!,
      kind: bare(c[2]!),
      proof: bare(c[3]!),
      fixture: /`([^`]+)`/.exec(c[4]!)?.[1] ?? null,
    }));
}

function versionRows(): Map<HostId, { proven: string; format: string }> {
  const rows = section('| Host | Versão provada |', '## 1.')
    .map(cells)
    .filter((c) => HOST_NAMES[c[0] ?? ''] !== undefined);
  return new Map(rows.map((c) => [HOST_NAMES[c[0]!]!, { proven: bare(c[1]!), format: bare(c[2]!) }]));
}

const claims = (kind: string): boolean => kind === 'INJ' || kind.startsWith('TRF');

const adapters = new Map<HostId, HostAdapter>();
beforeAll(async () => {
  for (const id of HOST_IDS) adapters.set(id, await loadHostAdapter(id));
});

describe('capability matrix (AT-541)', () => {
  it('states the same proven version as each installer, with its capture', () => {
    const versions = versionRows();
    expect([...versions.keys()].sort()).toEqual([...HOST_IDS].sort());
    for (const id of HOST_IDS) {
      const { proven, format } = versions.get(id)!;
      expect(adapters.get(id)!.installer.provenVersions, id).toEqual([proven]);
      expect(existsSync(join(FIXTURES, id, proven, 'CAPTURE.md')), `${id} ${proven}`).toBe(true);
      expect(existsSync(join(FIXTURES, id, format, 'CAPTURE.md')), `${id} ${format}`).toBe(true);
    }
  });

  it('claims INJ or TRF only in the cells that have a proof on record', () => {
    const claimed = capabilityRows()
      .filter((r) => claims(r.kind))
      .map((r) => `${r.capability}|${r.host}|${r.kind}`);
    expect(claimed.sort()).toEqual([...PROVEN_CELLS].sort());
  });

  it('backs every INJ and TRF cell with a model or stub proof and a captured answer', () => {
    const versions = versionRows();
    for (const row of capabilityRows().filter((r) => claims(r.kind))) {
      const label = `${row.capability} ${row.host}`;
      expect(['M', 'S'], label).toContain(row.proof);
      // A `*.stdout.json` exists only for an answer whose effect was seen on the real host.
      expect(row.fixture, label).toMatch(new RegExp(`^${row.host}/.+\\.stdout\\.json$`));
      expect(row.fixture!.split('/')[1], label).toBe(versions.get(row.host)!.format);
      expect(existsSync(join(FIXTURES, ...row.fixture!.split('/'))), row.fixture!).toBe(true);
    }
  });

  it('backs every INJ, TRF and blocking cell with a capture of the proven version', () => {
    const versions = versionRows();
    for (const row of capabilityRows().filter((r) => claims(r.kind))) {
      expect(row.fixture!.split('/')[1], `${row.capability} ${row.host}`).toBe(versions.get(row.host)!.proven);
    }
  });

  it('matches what each adapter declares, event by event', () => {
    const rows = capabilityRows();
    const proofOf = { model: 'M', 'host-stub': 'S', 'host-no-model': 'H', doc: 'D', none: '—' } as const;
    for (const id of HOST_IDS) {
      for (const capability of adapters.get(id)!.capabilities) {
        const label = `${capability.event} ${id}`;
        const matching = rows.filter((r) => r.host === id && EVENT_ROWS[r.capability] === capability.event);
        expect(matching, label).toHaveLength(1);
        expect(matching[0]!.kind, label).toBe(capability.capability);
        // On an N/D row the matrix may cite what proved the absence; the adapter claims no proof.
        if (capability.capability !== 'N/D') expect(matching[0]!.proof, label).toBe(proofOf[capability.proof]);
      }
      const blocking = rows.some((r) => r.host === id && r.kind === 'TRF(block)');
      expect(adapters.get(id)!.capabilities.some((c) => c.blocks), id).toBe(blocking);
    }
  });
});

describe('delivery documents (AT-547)', () => {
  it('the guide covers every host, its proven version and every command', async () => {
    const guide = read('docs', 'guides', 'agent-hosts.md');
    for (const id of HOST_IDS) {
      expect(guide).toContain(`aether host install --host ${id} --json`);
      expect(guide).toContain(`aether host uninstall --host ${id} --json`);
      for (const version of adapters.get(id)!.installer.provenVersions) expect(guide).toContain(version);
    }
    for (const command of ['host detect', 'host plan', 'host status', 'hook run']) {
      expect(guide).toContain(`aether ${command}`);
    }
    expect(read('mkdocs.yml')).toContain('guides/agent-hosts.md');
  });

  it('the runbook exists, before or after the round is archived', () => {
    const name = 'RUNBOOK_R5_HARNESS_ADAPTERS.md';
    const places = [
      join(ROOT, '.agents', 'sdd', 'reports', name),
      join(ROOT, '.agents', 'sdd', 'archive', 'R5-HARNESS-ADAPTERS', name),
    ];
    expect(places.some(existsSync)).toBe(true);
  });
});
