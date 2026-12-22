import { EXIT_CODE_METADATA, type ExitCodeDescriptor } from '../../contracts/exit-codes.js';
import {
  loadManifest,
  loadSchemaRegistry,
  resolvePackageRoot,
  type AetherManifest,
} from '../../contracts/registry.js';

export type HelpTopic =
  | 'root'
  | 'doctor'
  | 'describe'
  | 'contracts'
  | 'contracts validate'
  | 'contracts list'
  | 'context'
  | 'context admit'
  | 'version'
  | 'help';

export interface VersionReport {
  readonly schema: 'aether.VersionReport/v1';
  readonly name: string;
  readonly cli_version: string;
  readonly ecosystem: string;
  readonly contract_standard: string;
  readonly node_version: string;
  readonly platform: NodeJS.Platform;
  readonly arch: string;
  readonly determinism: string;
}

export interface HelpOptionDescriptor {
  readonly flags: string;
  readonly description: string;
}

export interface HelpCommandDescriptor {
  readonly usage: string;
  readonly description: string;
}

export interface HelpReport {
  readonly schema: 'aether.HelpReport/v1';
  readonly topic: HelpTopic;
  readonly name: string;
  readonly cli_version: string;
  readonly summary: string;
  readonly usage: string;
  readonly commands?: readonly HelpCommandDescriptor[];
  readonly options: readonly HelpOptionDescriptor[];
  readonly examples: readonly string[];
  readonly exit_codes?: readonly ExitCodeDescriptor[];
  readonly planned_commands?: readonly { readonly id: string; readonly round: string }[];
}

export interface ContractsListItem {
  readonly id: string;
  readonly producer: string;
  readonly consumer: string;
  readonly file: string;
}

export interface ContractsListReport {
  readonly schema: 'aether.ContractsListReport/v1';
  readonly count: number;
  readonly contracts: readonly ContractsListItem[];
}

interface TopicSpec {
  readonly summary: string;
  readonly usage: string;
  readonly commands?: readonly HelpCommandDescriptor[];
  readonly options: readonly HelpOptionDescriptor[];
  readonly examples: readonly string[];
  readonly includeExitCodes?: boolean;
  readonly includePlanned?: boolean;
}

const TOPIC_SPECS: Readonly<Record<HelpTopic, TopicSpec>> = {
  root: {
    summary: 'CLI determinística (D3) de Context Engineering do ecossistema Olimpo.',
    usage: 'aether <comando> [opções]',
    commands: [
      {
        usage: 'doctor',
        description: 'Verifica ambiente Node LTS (>= 24.0.0), node:sqlite/FTS5 e schemas carregados',
      },
      {
        usage: 'describe',
        description: 'Publica metadados da CLI, versões de schema e tabela canônica de exit codes',
      },
      {
        usage: 'contracts list',
        description: 'Lista todos os schemas JSON Schema Draft 2020-12 registrados',
      },
      {
        usage: 'contracts validate <file> --schema <id>',
        description: 'Valida um arquivo JSON local contra um schema registrado (<= 10 MiB)',
      },
      {
        usage: 'context admit <request-file|->',
        description: 'Admite contexto L0–L3 em SQLite WAL com CAS e emite ContextProjection/v1',
      },
      {
        usage: 'version',
        description: 'Exibe a versão da CLI e informações do runtime Node.js',
      },
      {
        usage: 'help [comando]',
        description: 'Exibe ajuda geral ou detalhada de um comando',
      },
    ],
    options: [
      { flags: '-h, --help', description: 'Exibe esta ajuda (ou ajuda do subcomando)' },
      { flags: '-v, -V, --version', description: 'Exibe a versão da CLI e encerra' },
      { flags: '--json', description: 'Emite saída estruturada em JSON puro em stdout' },
    ],
    examples: [
      'aether doctor --json',
      'aether doctor --json --strict-compile',
      'aether describe --json',
      'aether contracts list',
      'aether contracts validate payload.json --schema r05.Envelope/v1 --json',
      'aether help contracts validate',
    ],
    includeExitCodes: true,
    includePlanned: true,
  },
  doctor: {
    summary: 'Executa verificação de saúde do runtime, SQLite/FTS5 e contratos carregados.',
    usage: 'aether doctor [opções]',
    options: [
      { flags: '--strict-compile', description: 'Compila todos os 9 schemas com Ajv2020 em modo strict' },
      { flags: '--json', description: 'Emite saída compacta em JSON puro em stdout' },
      { flags: '-h, --help', description: 'Exibe a ajuda do comando doctor' },
    ],
    examples: [
      'aether doctor',
      'aether doctor --json',
      'aether doctor --json --strict-compile',
    ],
  },
  describe: {
    summary: 'Publica manifesto estruturado de comandos, contratos e exit codes canônicos.',
    usage: 'aether describe [opções]',
    options: [
      { flags: '--json', description: 'Emite saída compacta em JSON puro em stdout' },
      { flags: '-h, --help', description: 'Exibe a ajuda do comando describe' },
    ],
    examples: ['aether describe', 'aether describe --json'],
  },
  contracts: {
    summary: 'Inspeciona e valida contratos JSON Schema Draft 2020-12 registrados.',
    usage: 'aether contracts <subcomando> [opções]',
    commands: [
      { usage: 'list', description: 'Lista os 9 contratos registrados (id, produtor -> consumidor, arquivo)' },
      {
        usage: 'validate <file> --schema <id>',
        description: 'Valida um payload JSON contra o schema especificado (limite <= 10 MiB)',
      },
    ],
    options: [
      { flags: '--json', description: 'Emite saída estruturada em JSON puro em stdout' },
      { flags: '-h, --help', description: 'Exibe a ajuda do grupo contracts' },
    ],
    examples: [
      'aether contracts list',
      'aether contracts list --json',
      'aether contracts validate payload.json --schema r05.Envelope/v1 --json',
    ],
  },
  'contracts list': {
    summary: 'Lista todos os schemas JSON Schema Draft 2020-12 registrados em contracts/.',
    usage: 'aether contracts list [opções]',
    options: [
      { flags: '--json', description: 'Emite lista estruturada em JSON puro em stdout' },
      { flags: '-h, --help', description: 'Exibe a ajuda do comando contracts list' },
    ],
    examples: ['aether contracts list', 'aether contracts list --json'],
  },
  'contracts validate': {
    summary: 'Valida um arquivo JSON local contra um schema registrado usando Ajv2020 strict.',
    usage: 'aether contracts validate <file> --schema <id> [opções]',
    options: [
      { flags: '--schema <id>', description: 'ID canônico do schema (ex.: r05.Envelope/v1)' },
      { flags: '--json', description: 'Emite saída compacta em JSON puro em stdout' },
      { flags: '-h, --help', description: 'Exibe a ajuda do comando contracts validate' },
    ],
    examples: [
      'aether contracts validate payload.json --schema r05.Envelope/v1',
      'aether contracts validate payload.json --schema aether.ContextRequest/v1 --json',
    ],
  },
  context: {
    summary: 'Opera o plano de controle determinístico (D3) de camadas L0–L3, orçamento e CAS.',
    usage: 'aether context <subcomando> [opções]',
    commands: [
      {
        usage: 'admit <request-file|->',
        description: 'Executa admissão e projeção de contexto (entrada ContextRequest/v1, saída ContextProjection/v1)',
      },
    ],
    options: [
      { flags: '--json', description: 'Emite saída estruturada em JSON puro em stdout' },
      { flags: '-h, --help', description: 'Exibe a ajuda do grupo context' },
    ],
    examples: [
      'aether context admit request.json --json',
      'aether context admit request.json --db .aether/aether.db --json',
    ],
  },
  'context admit': {
    summary: 'Admite e projeta contexto L0–L3 com estabilidade de prefixo L0+L1 e CAS em SQLite WAL.',
    usage: 'aether context admit <request-file|-> [opções]',
    options: [
      { flags: '--db <path>', description: 'Caminho do banco SQLite WAL (default: .aether/aether.db)' },
      { flags: '--fixtures-dir <path>', description: 'Diretório base das fixtures dos providers simulados' },
      { flags: '--candidates <file>', description: 'Arquivo JSON opcional com itens candidatos L2/L3' },
      { flags: '--json', description: 'Emite ContextProjection/v1 compacto em JSON puro em stdout' },
      { flags: '-h, --help', description: 'Exibe a ajuda do comando context admit' },
    ],
    examples: [
      'aether context admit request.json --json',
      'aether context admit request.json --db .aether/aether.db --candidates candidates.json --json',
    ],
  },
  version: {
    summary: 'Exibe a versão da CLI e informações do ambiente Node.js.',
    usage: 'aether version [--json] | aether --version [--json]',
    options: [
      { flags: '--json', description: 'Emite relatório aether.VersionReport/v1 em JSON puro' },
      { flags: '-h, --help', description: 'Exibe a ajuda do comando version' },
    ],
    examples: ['aether --version', 'aether -v', 'aether version --json'],
  },
  help: {
    summary: 'Exibe ajuda geral ou ajuda específica de um comando ou subcomando.',
    usage: 'aether help [comando] [subcomando] [--json]',
    options: [
      { flags: '--json', description: 'Emite relatório aether.HelpReport/v1 em JSON puro' },
      { flags: '-h, --help', description: 'Exibe esta ajuda' },
    ],
    examples: [
      'aether help',
      'aether help doctor',
      'aether help contracts',
      'aether help contracts validate',
      'aether help --json',
    ],
  },
};

export function resolveHelpTopic(tokens: readonly string[]): HelpTopic | undefined {
  if (tokens.length === 0) return 'root';
  const normalized = tokens.map((token) => token.trim().toLowerCase()).join(' ');
  switch (normalized) {
    case 'root':
      return 'root';
    case 'doctor':
      return 'doctor';
    case 'describe':
      return 'describe';
    case 'contracts':
      return 'contracts';
    case 'contracts validate':
      return 'contracts validate';
    case 'contracts list':
      return 'contracts list';
    case 'context':
      return 'context';
    case 'context admit':
      return 'context admit';
    case 'version':
      return 'version';
    case 'help':
      return 'help';
    default:
      return undefined;
  }
}

function loadSafeManifest(rootDir: string): AetherManifest {
  return loadManifest(rootDir);
}

export function buildVersionReport(rootDir: string = resolvePackageRoot()): VersionReport {
  const manifest = loadSafeManifest(rootDir);
  return {
    schema: 'aether.VersionReport/v1',
    name: manifest.name,
    cli_version: manifest.cli_version,
    ecosystem: manifest.ecosystem,
    contract_standard: manifest.contract_standard,
    node_version: process.version,
    platform: process.platform,
    arch: process.arch,
    determinism: manifest.runtime.determinism,
  };
}

export function formatVersionText(report: VersionReport): string {
  return `${report.name} ${report.cli_version} (node ${report.node_version}, ${report.platform}/${report.arch}, ${report.determinism})\n`;
}

export function buildHelpReport(
  topic: HelpTopic,
  rootDir: string = resolvePackageRoot(),
): HelpReport {
  const manifest = loadSafeManifest(rootDir);
  const spec = TOPIC_SPECS[topic];
  const planned =
    spec.includePlanned === true
      ? manifest.commands.planned.map((entry) => ({
          id: entry.id,
          round: entry.round ?? 'PLANNED',
        }))
      : undefined;

  return {
    schema: 'aether.HelpReport/v1',
    topic,
    name: manifest.name,
    cli_version: manifest.cli_version,
    summary: spec.summary,
    usage: spec.usage,
    ...(spec.commands ? { commands: spec.commands } : {}),
    options: spec.options,
    examples: spec.examples,
    ...(spec.includeExitCodes === true ? { exit_codes: EXIT_CODE_METADATA } : {}),
    ...(planned ? { planned_commands: planned } : {}),
  };
}

export function formatHelpText(
  topic: HelpTopic,
  rootDir: string = resolvePackageRoot(),
): string {
  const report = buildHelpReport(topic, rootDir);
  const lines: string[] = [];

  lines.push(`${report.name} ${report.cli_version} — ${report.summary}`);
  lines.push('');
  lines.push('Uso:');
  lines.push(`  ${report.usage}`);

  if (report.commands && report.commands.length > 0) {
    const width = Math.max(...report.commands.map((cmd) => cmd.usage.length)) + 2;
    lines.push('');
    lines.push('Comandos:');
    for (const cmd of report.commands) {
      lines.push(`  ${cmd.usage.padEnd(width)}${cmd.description}`);
    }
  }

  if (report.options.length > 0) {
    const width = Math.max(...report.options.map((opt) => opt.flags.length)) + 2;
    lines.push('');
    lines.push('Opções:');
    for (const opt of report.options) {
      lines.push(`  ${opt.flags.padEnd(width)}${opt.description}`);
    }
  }

  if (report.exit_codes && report.exit_codes.length > 0) {
    lines.push('');
    lines.push('Exit codes:');
    for (const item of report.exit_codes) {
      lines.push(`  ${String(item.code)}  ${item.symbol.padEnd(26)}${item.description}`);
    }
  }

  if (report.examples.length > 0) {
    lines.push('');
    lines.push('Exemplos:');
    for (const example of report.examples) {
      lines.push(`  ${example}`);
    }
  }

  if (report.planned_commands && report.planned_commands.length > 0) {
    lines.push('');
    lines.push('Planejados (próximos rounds):');
    for (const planned of report.planned_commands) {
      lines.push(`  [${planned.round}] ${planned.id}`);
    }
  }

  lines.push('');
  lines.push('Dica: use "aether help <comando>" ou "aether <comando> --help" para detalhes.');

  return `${lines.join('\n')}\n`;
}

export function buildContractsListReport(
  rootDir: string = resolvePackageRoot(),
): ContractsListReport {
  const manifest = loadSafeManifest(rootDir);
  const registry = loadSchemaRegistry(rootDir, manifest);
  const contracts = registry.list().map((entry) => ({
    id: entry.id,
    producer: entry.producer,
    consumer: entry.consumer,
    file: entry.file,
  }));

  return {
    schema: 'aether.ContractsListReport/v1',
    count: contracts.length,
    contracts,
  };
}

export function formatContractsListText(report: ContractsListReport): string {
  const idWidth = Math.max('ID'.length, ...report.contracts.map((item) => item.id.length)) + 2;
  const flowLabels = report.contracts.map((item) => `${item.producer} -> ${item.consumer}`);
  const flowWidth = Math.max('FLUXO'.length, ...flowLabels.map((label) => label.length)) + 2;

  const lines: string[] = [
    `Contratos registrados (${report.count}):`,
    '',
    `  ${'ID'.padEnd(idWidth)}${'FLUXO'.padEnd(flowWidth)}ARQUIVO`,
  ];

  for (let i = 0; i < report.contracts.length; i += 1) {
    const item = report.contracts[i];
    const flow = flowLabels[i];
    if (!item || !flow) continue;
    lines.push(`  ${item.id.padEnd(idWidth)}${flow.padEnd(flowWidth)}${item.file}`);
  }

  return `${lines.join('\n')}\n`;
}
