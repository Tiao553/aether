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
  | 'output'
  | 'output offload'
  | 'output filter'
  | 'output restore'
  | 'output gc'
  | 'window'
  | 'window inspect'
  | 'window maintain'
  | 'session'
  | 'session checkpoint'
  | 'session restore'
  | 'benchmark'
  | 'benchmark run'
  | 'ctx'
  | 'ctx read'
  | 'mcp'
  | 'mcp serve'
  | 'host'
  | 'host detect'
  | 'host plan'
  | 'host install'
  | 'host status'
  | 'host uninstall'
  | 'hook'
  | 'hook run'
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

const JSON_OPTION = { flags: '--json', description: 'Emite saída compacta em JSON puro em stdout' };
const HELP_OPTION = { flags: '-h, --help', description: 'Exibe a ajuda' };
const HOST_OPTION = { flags: '--host <id>', description: 'claude | codex | copilot | antigravity' };
const ROOT_OPTION = { flags: '--root <dir>', description: 'Raiz do projeto (default: cwd)' };
const SCOPE_OPTION = { flags: '--scope <project|user>', description: 'Escopo de instalação (default: project)' };
const ENFORCE_OPTION = { flags: '--enforce', description: 'pre.tool passa a negar sem autorização válida (só em versão de host provada)' };

function hostTopic(
  name: string,
  summary: string,
  options: readonly HelpOptionDescriptor[],
  example: string,
): TopicSpec {
  return {
    summary,
    usage: `aether host ${name} [opções]`,
    options: [...options, JSON_OPTION, HELP_OPTION],
    examples: [example],
  };
}

const HOST_TOPICS = {
  host: {
    summary: 'Integra o Aether aos hosts de agente por hooks instaláveis e reversíveis.',
    usage: 'aether host <subcomando> [opções]',
    commands: [
      { usage: 'detect', description: 'Lista os 4 hosts com presença e versão' },
      { usage: 'plan', description: 'Mostra o que install faria, sem escrever' },
      { usage: 'install', description: 'Instala os hooks e grava o manifesto reversível' },
      { usage: 'status', description: 'Instalação, consistência, capacidades e confiança' },
      { usage: 'uninstall', description: 'Remove só o que o Aether adicionou' },
    ],
    options: [JSON_OPTION, HELP_OPTION],
    examples: ['aether host install --host claude --json'],
  },
  'host detect': hostTopic('detect', 'Lista os 4 hosts com presença e versão.', [], 'aether host detect --json'),
  'host plan': hostTopic(
    'plan',
    'Calcula a instalação em memória; não escreve nada.',
    [HOST_OPTION, SCOPE_OPTION, ENFORCE_OPTION, ROOT_OPTION],
    'aether host plan --host codex --json',
  ),
  'host install': hostTopic(
    'install',
    'Instala os hooks do host; repetir não altera nenhum byte.',
    [
      HOST_OPTION,
      SCOPE_OPTION,
      ENFORCE_OPTION,
      ROOT_OPTION,
      { flags: '--workspace <id>', description: 'Escopo gravado no manifesto (default: local)' },
      { flags: '--project <id>', description: 'Default: <diretório>-<8 hex do caminho real>' },
      { flags: '--role <role>', description: 'Default: builder' },
    ],
    'aether host install --host claude --root ./repo --json',
  ),
  'host status': hostTopic(
    'status',
    'Relata instalação, versão detectada e versões provadas, capacidades por evento, confiança e bloqueio ativo.',
    [HOST_OPTION, ROOT_OPTION],
    'aether host status --json',
  ),
  'host uninstall': hostTopic(
    'uninstall',
    'Remove as entradas do Aether, preservando o que é do usuário.',
    [HOST_OPTION, SCOPE_OPTION, ROOT_OPTION],
    'aether host uninstall --host claude --json',
  ),
  hook: {
    summary: 'Handler único dos hooks de host.',
    usage: 'aether hook run --host <id> [opções]',
    commands: [{ usage: 'run', description: 'Processa um evento do host recebido em stdin' }],
    options: [HELP_OPTION],
    examples: ['aether help hook run'],
  },
  'hook run': {
    summary:
      'Processa um evento de hook (JSON em stdin). Exceção aos exit codes: sai sempre com 0, mesmo com diagnóstico em stderr; stdout só tem a resposta do host.',
    usage: 'aether hook run --host <id> [--root <dir>] [--event <nativo>] [--enforce]',
    options: [
      HOST_OPTION,
      { flags: '--root <dir>', description: 'Raiz do projeto instalado (ausente no escopo user)' },
      { flags: '--event <nativo>', description: 'Nome do evento, para hosts que não o enviam no payload' },
      ENFORCE_OPTION,
    ],
    examples: ['aether hook run --host claude --root ./repo'],
  },
} satisfies Record<string, TopicSpec>;

const TOPIC_SPECS: Readonly<Record<HelpTopic, TopicSpec>> = {
  ...HOST_TOPICS,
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
        usage: 'output <offload|filter|restore|gc>',
        description: 'Gerencia Blob Store SHA-256, filtro Snip XOR RTK, busca/restore FTS5 e GC',
      },
      {
        usage: 'window <inspect|maintain>',
        description: 'Inspeciona e mantém a janela TCP/AIMD + Lacuna com histerese (D3)',
      },
      {
        usage: 'session <checkpoint|restore>',
        description: 'Cria snapshots determinísticos e restaura sessão com revalidação TaskAuthorization/v3',
      },
      {
        usage: 'host <detect|plan|install|status|uninstall>',
        description: 'Instala e inspeciona os hooks do Aether em Claude Code, Codex, Copilot e Antigravity',
      },
      {
        usage: 'hook run --host <id>',
        description: 'Handler chamado pelos hosts; sempre sai com exit 0',
      },
      {
        usage: 'benchmark run',
        description: 'Executa workload reproduzível do MVP F1-A e reporta métricas líquidas D3',
      },
      {
        usage: 'ctx read <uri>',
        description: 'Lê recorte determinístico (D3) via ctx:// (AST WASM ou fallback estrutural)',
      },
      {
        usage: 'mcp serve --read-only',
        description: 'Expõe servidor MCP read-only opt-in via stdio JSON-RPC 2.0 (ctx_read e output_restore)',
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
      { flags: '--strict-compile', description: 'Compila todos os 15 schemas com Ajv2020 em modo strict' },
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
      { usage: 'list', description: 'Lista os 15 contratos registrados (id, produtor -> consumidor, arquivo)' },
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
      'aether context admit request.json --providers-dir <dir> --json',
      'aether context admit request.json --providers-dir <dir> --db .aether/aether.db --json',
    ],
  },
  'context admit': {
    summary: 'Admite e projeta contexto L0–L3 com estabilidade de prefixo L0+L1 e CAS em SQLite WAL.',
    usage: 'aether context admit <request-file|-> [opções]',
    options: [
      { flags: '--providers-dir <path>', description: 'Diretório explícito dos providers (obrigatório salvo --fixtures-dir/--candidates)' },
      { flags: '--db <path>', description: 'Caminho do banco SQLite WAL (default: .aether/aether.db)' },
      { flags: '--fixtures-dir <path>', description: 'Alias de compatibilidade/dev para --providers-dir' },
      { flags: '--candidates <file>', description: 'Arquivo JSON opcional com itens candidatos L2/L3' },
      { flags: '--json', description: 'Emite ContextProjection/v1 compacto em JSON puro em stdout' },
      { flags: '-h, --help', description: 'Exibe a ajuda do comando context admit' },
    ],
    examples: [
      'aether context admit request.json --providers-dir <dir> --json',
      'aether context admit request.json --providers-dir <dir> --db .aether/aether.db --candidates candidates.json --json',
    ],
  },
  output: {
    summary: 'Opera o plano de outputs imutável (Blob Store SHA-256, OutputFilter Snip XOR RTK e FTS5).',
    usage: 'aether output <subcomando> [opções]',
    commands: [
      { usage: 'offload <file|->', description: 'Armazena output bruto no Blob Store SHA-256 e indexa em FTS5' },
      { usage: 'filter <file|-|artifact_uri>', description: 'Aplica Snip XOR RTK preservando evidências e linhagem D3_TCP_MICRO_FOLD' },
      { usage: 'restore [artifact_uri] [--query <termo>]', description: 'Restaura payload byte-a-byte verificado ou busca via FTS5 no escopo' },
      { usage: 'gc [--dry-run]', description: 'Remove blobs órfãos não referenciados e arquivos .tmp expirados' },
    ],
    options: [
      { flags: '--json', description: 'Emite saída estruturada em JSON puro em stdout' },
      { flags: '-h, --help', description: 'Exibe a ajuda do grupo output' },
    ],
    examples: [
      'aether output offload logs/pytest-fail.log --workspace ws-01 --project proj-a --json',
      'aether output filter logs/tsc-fail.log --engine snip --json',
      'aether output restore --query PermissionError --workspace ws-01 --project proj-a --json',
    ],
  },
  'output offload': {
    summary: 'Armazena output bruto no Blob Store atômico SHA-256 e indexa metadados em SQLite FTS5.',
    usage: 'aether output offload <file|-> [opções]',
    options: [
      { flags: '--workspace <id>', description: 'Identificador de workspace (default: default)' },
      { flags: '--project <id>', description: 'Identificador de projeto (default: default)' },
      { flags: '--role <role>', description: 'Papel do agente (default: builder)' },
      { flags: '--session <id>', description: 'Identificador da sessão (default: sess-default)' },
      { flags: '--cwd <path>', description: 'Sobrescreve cwd extraído do log' },
      { flags: '--command <cmd>', description: 'Sobrescreve comando extraído do log' },
      { flags: '--exit-code <int>', description: 'Sobrescreve exit_code extraído do log' },
      { flags: '--db <path>', description: 'Caminho do banco SQLite WAL (default: .aether/aether.db)' },
      { flags: '--blob-dir <path>', description: 'Diretório raiz do Blob Store (default: .aether/blobs)' },
      { flags: '--json', description: 'Emite aether.OutputOffloadResult/v1 em JSON puro' },
      { flags: '-h, --help', description: 'Exibe a ajuda do comando output offload' },
    ],
    examples: [
      'aether output offload log.txt --workspace ws-01 --project proj-a --session sess-1 --json',
    ],
  },
  'output filter': {
    summary: 'Filtra output extenso usando exclusivamente Snip XOR RTK preservando evidências críticas.',
    usage: 'aether output filter <file|-|artifact_uri> [opções]',
    options: [
      { flags: '--engine <snip|rtk>', description: 'Engine determinístico (mutuamente exclusivo: snip XOR rtk)' },
      { flags: '--snip', description: 'Ativa engine Snip (proibido combinar com --rtk)' },
      { flags: '--rtk', description: 'Ativa engine RTK (proibido combinar com --snip)' },
      { flags: '--workspace <id>', description: 'Identificador de workspace' },
      { flags: '--project <id>', description: 'Identificador de projeto' },
      { flags: '--session <id>', description: 'Identificador da sessão' },
      { flags: '--db <path>', description: 'Caminho do banco SQLite WAL' },
      { flags: '--blob-dir <path>', description: 'Diretório raiz do Blob Store' },
      { flags: '--json', description: 'Emite aether.OutputFilterResult/v1 em JSON puro' },
      { flags: '-h, --help', description: 'Exibe a ajuda do comando output filter' },
    ],
    examples: [
      'aether output filter logs/pytest-fail.log --snip --json',
      'aether output filter logs/git-diff.log --rtk --json',
    ],
  },
  'output restore': {
    summary: 'Restaura payload original byte-a-byte (SHA-256) ou executa busca lexical FTS5 no escopo.',
    usage: 'aether output restore [artifact_uri] [--query <termo>] [opções]',
    options: [
      { flags: '--query <termo>', description: 'Consulta lexical FTS5 restrita ao escopo (exclusiva com artifact_uri)' },
      { flags: '--limit <n>', description: 'Limite máximo de matches FTS5 (1..200, default: 50)' },
      { flags: '--workspace <id>', description: 'Identificador de workspace' },
      { flags: '--project <id>', description: 'Identificador de projeto' },
      { flags: '--session <id>', description: 'Filtra busca FTS5 por session_id' },
      { flags: '--db <path>', description: 'Caminho do banco SQLite WAL' },
      { flags: '--blob-dir <path>', description: 'Diretório raiz do Blob Store' },
      { flags: '--json', description: 'Emite aether.OutputRestoreResult/v1 em JSON puro' },
      { flags: '-h, --help', description: 'Exibe a ajuda do comando output restore' },
    ],
    examples: [
      'aether output restore artifact://sha256/<64-hex> --workspace ws-01 --project proj-a --json',
      'aether output restore --query TS2322 --workspace ws-01 --project proj-a --json',
    ],
  },
  'output gc': {
    summary: 'Executa garbage collection mark-and-sweep de blobs órfãos e .tmp expirados.',
    usage: 'aether output gc [opções]',
    options: [
      { flags: '--dry-run', description: 'Lista blobs e .tmp candidatos sem remover arquivos' },
      { flags: '--max-temp-age-ms <ms>', description: 'Idade mínima em ms para limpeza de .tmp órfãos (default: 60000)' },
      { flags: '--db <path>', description: 'Caminho do banco SQLite WAL (default: .aether/aether.db)' },
      { flags: '--blob-dir <path>', description: 'Diretório raiz do Blob Store (default: .aether/blobs)' },
      { flags: '--json', description: 'Emite aether.OutputGcResult/v1 em JSON puro' },
      { flags: '-h, --help', description: 'Exibe a ajuda do comando output gc' },
    ],
    examples: [
      'aether output gc --dry-run --db .aether/aether.db --blob-dir .aether/blobs --json',
      'aether output gc --db .aether/aether.db --blob-dir .aether/blobs --json',
    ],
  },
  window: {
    summary: 'Controla dinamicamente a janela TCP/AIMD + Lacuna com histerese (100% D3).',
    usage: 'aether window <subcomando> [opções]',
    commands: [
      { usage: 'inspect', description: 'Inspeciona métricas de orçamento, Lacuna e estado da janela' },
      { usage: 'maintain', description: 'Aplica step AIMD/micro_fold em L3 com CAS e sinalização COMPACTION D3' },
    ],
    options: [
      { flags: '--json', description: 'Emite saída estruturada em JSON puro em stdout' },
      { flags: '-h, --help', description: 'Exibe a ajuda do grupo window' },
    ],
    examples: [
      'aether window inspect --session sess-r1-01 --workspace ws-01 --project proj-a --json',
      'aether window maintain --session sess-r1-01 --expected-revision 1 --workspace ws-01 --project proj-a --json',
    ],
  },
  'window inspect': {
    summary: 'Inspeciona o estado atual da janela TCP/AIMD, limiares de Lacuna e razão L0+L1.',
    usage: 'aether window inspect --session <id> [opções]',
    options: [
      { flags: '--session <id>', description: 'Identificador da sessão (obrigatório)' },
      { flags: '--workspace <id>', description: 'Identificador de workspace' },
      { flags: '--project <id>', description: 'Identificador de projeto' },
      { flags: '--role <role>', description: 'Papel do agente (default: builder)' },
      { flags: '--profile <file>', description: 'Arquivo JSON com ModelProfile' },
      { flags: '--input-limit <int>', description: 'Limite de entrada do modelo (default: 200000)' },
      { flags: '--output-reserve <int>', description: 'Reserva de saída (default: 8192)' },
      { flags: '--lacuna-ratio <num>', description: 'Razão alvo de Lacuna (default: 0.3)' },
      { flags: '--safe-boundary', description: 'Avalia transição COMPACTION em fronteira segura' },
      { flags: '--db <path>', description: 'Caminho do banco SQLite WAL' },
      { flags: '--json', description: 'Emite aether.WindowInspectReport/v1 em JSON puro' },
      { flags: '-h, --help', description: 'Exibe a ajuda do comando window inspect' },
    ],
    examples: ['aether window inspect --session sess-1 --workspace ws-01 --project proj-a --json'],
  },
  'window maintain': {
    summary: 'Executa passo determinístico TCP/AIMD + micro_fold em L3 sob CAS.',
    usage: 'aether window maintain --session <id> --expected-revision <int> [opções]',
    options: [
      { flags: '--session <id>', description: 'Identificador da sessão (obrigatório)' },
      { flags: '--expected-revision <int>', description: 'Revisão esperada para CAS (obrigatório)' },
      { flags: '--workspace <id>', description: 'Identificador de workspace' },
      { flags: '--project <id>', description: 'Identificador de projeto' },
      { flags: '--role <role>', description: 'Papel do agente (default: builder)' },
      { flags: '--profile <file>', description: 'Arquivo JSON com ModelProfile' },
      { flags: '--engine <snip|rtk>', description: 'Engine de OutputFilter para micro_fold (default: snip)' },
      { flags: '--safe-boundary', description: 'Autoriza transição COMPACTION se L3 esgotado' },
      { flags: '--db <path>', description: 'Caminho do banco SQLite WAL' },
      { flags: '--blob-dir <path>', description: 'Diretório raiz do Blob Store' },
      { flags: '--json', description: 'Emite aether.WindowMaintainReport/v1 em JSON puro' },
      { flags: '-h, --help', description: 'Exibe a ajuda do comando window maintain' },
    ],
    examples: [
      'aether window maintain --session sess-1 --expected-revision 1 --workspace ws-01 --project proj-a --json',
    ],
  },
  session: {
    summary: 'Gerencia continuidade determinística (D3) de sessão com revalidação de autorização.',
    usage: 'aether session <subcomando> [opções]',
    commands: [
      { usage: 'checkpoint <payload-file|->', description: 'Captura snapshot imutável da sessão com CAS e digest SHA-256' },
      { usage: 'restore <payload-file|->', description: 'Revalida TaskAuthorization/v3, escopo, revisão e digest sem repetir side effects' },
    ],
    options: [
      { flags: '--json', description: 'Emite saída estruturada em JSON puro em stdout' },
      { flags: '-h, --help', description: 'Exibe a ajuda do grupo session' },
    ],
    examples: [
      'aether session checkpoint cp-req.json --db .aether/aether.db --json',
      'aether session restore rs-req.json --db .aether/aether.db --json',
    ],
  },
  'session checkpoint': {
    summary: 'Persiste snapshot imutável de continuidade em SQLite STRICT (100% D3).',
    usage: 'aether session checkpoint <payload-file|-> [opções]',
    options: [
      { flags: '--db <path>', description: 'Caminho do banco SQLite WAL (default: .aether/aether.db)' },
      { flags: '--now <iso>', description: 'Relógio determinístico ISO-8601 UTC para validação temporal' },
      { flags: '--telemetry-path <path>', description: 'Log NDJSON append-only para emitir aether.MetricEvent/v1' },
      { flags: '--json', description: 'Emite aether.CheckpointResult/v1 compacto em JSON puro' },
      { flags: '-h, --help', description: 'Exibe a ajuda do comando session checkpoint' },
    ],
    examples: [
      'aether session checkpoint cp-req.json --db .aether/aether.db --now 2026-12-23T12:00:00.000Z --json',
    ],
  },
  'session restore': {
    summary: 'Restaura sessão revalidando TaskAuthorization/v3, escopo, revisão e integridade (zero replay).',
    usage: 'aether session restore <payload-file|-> [opções]',
    options: [
      { flags: '--db <path>', description: 'Caminho do banco SQLite WAL (default: .aether/aether.db)' },
      { flags: '--now <iso>', description: 'Relógio determinístico ISO-8601 UTC para expiração' },
      { flags: '--telemetry-path <path>', description: 'Log NDJSON append-only para emitir aether.MetricEvent/v1' },
      { flags: '--json', description: 'Emite aether.RestoreResult/v1 compacto em JSON puro' },
      { flags: '-h, --help', description: 'Exibe a ajuda do comando session restore' },
    ],
    examples: [
      'aether session restore rs-req.json --db .aether/aether.db --now 2026-12-23T12:00:00.000Z --json',
    ],
  },
  benchmark: {
    summary: 'Executa benchmarks reproduzíveis (D3) sobre o workload de fixtures do MVP F1-A.',
    usage: 'aether benchmark <subcomando> [opções]',
    commands: [
      { usage: 'run', description: 'Executa admit, Snip/RTK, checkpoint, restore e cenário de revogação em tempdir isolado' },
    ],
    options: [
      { flags: '--json', description: 'Emite saída estruturada em JSON puro em stdout' },
      { flags: '-h, --help', description: 'Exibe a ajuda do grupo benchmark' },
    ],
    examples: ['aether benchmark run --json'],
  },
  'benchmark run': {
    summary: 'Executa o workload canônico F1-A e emite aether.BenchmarkReport/v1 (ou ComparativeBenchmarkReport/v1 com --comparative).',
    usage: 'aether benchmark run [opções]',
    options: [
      { flags: '--workload-dir <path>', description: 'Diretório raiz do workload (default: assets/benchmarks)' },
      { flags: '--fixtures-dir <path>', description: 'Alias de compatibilidade para --workload-dir' },
      { flags: '--comparative', description: 'Executa avaliação comparativa 4 estratégias × 12 dimensões (aether.ComparativeBenchmarkReport/v1)' },
      { flags: '--now <iso>', description: 'Relógio determinístico ISO-8601 UTC para reprodutibilidade' },
      { flags: '--telemetry-path <path>', description: 'Log NDJSON append-only para emitir eventos MetricEvent/v1' },
      { flags: '--output <path>', description: 'Caminho opcional para gravar o relatório JSON em disco' },
      { flags: '--json', description: 'Emite relatório compacto em JSON puro' },
      { flags: '-h, --help', description: 'Exibe a ajuda do comando benchmark run' },
    ],
    examples: [
      'aether benchmark run --now 2026-12-23T12:00:00.000Z --json',
      'aether benchmark run --comparative --now 2026-12-23T12:00:00.000Z --json',
    ],
  },
  ctx: {
    summary: 'Opera o plano de dados CTX determinístico (D3) via handles ctx://, AST WASM lazy-loaded e frescor Git.',
    usage: 'aether ctx <subcomando> [opções]',
    commands: [
      {
        usage: 'read <uri>',
        description: 'Lê arquivo, símbolo (#symbol) ou faixa de linhas (#Lstart-Lend) emitindo aether.CtxReadResult/v1',
      },
    ],
    options: [
      { flags: '--json', description: 'Emite saída estruturada em JSON puro em stdout' },
      { flags: '-h, --help', description: 'Exibe a ajuda do grupo ctx' },
    ],
    examples: [
      'aether ctx read ctx://src/app.ts#compute --root ./repo --json',
      'aether ctx read ctx://docs/guide.md#L1-L20 --root ./repo --json',
    ],
  },
  'ctx read': {
    summary: 'Lê recorte textual/AST via handle ctx:// com isolamento de AST fora de L0–L3 e frescor Git.',
    usage: 'aether ctx read <uri> [opções]',
    options: [
      { flags: '--root <dir>', description: 'Diretório raiz autorizado do repositório (default: cwd)' },
      { flags: '--timeout-ms <ms>', description: 'Timeout rígido em ms para WASM/Git (1..60000, default: 2000)' },
      { flags: '--max-tokens <n>', description: 'Limite máximo de tokens estimados no recorte (16..200000, default: 4096)' },
      { flags: '--expected-git-rev <rev>', description: 'Commit SHA ou source_revision esperado (divergência retorna exit 3)' },
      { flags: '--workspace <id>', description: 'Identificador de workspace (default: default)' },
      { flags: '--project <id>', description: 'Identificador de projeto (default: default)' },
      { flags: '--role <role>', description: 'Papel do agente (default: builder)' },
      { flags: '--json', description: 'Emite aether.CtxReadResult/v1 compacto em JSON puro em stdout' },
      { flags: '-h, --help', description: 'Exibe a ajuda do comando ctx read' },
    ],
    examples: [
      'aether ctx read ctx://src/app.ts#OrderService --root ./repo --json',
      'aether ctx read ctx://src/app.ts#L1-L40 --root ./repo --max-tokens 512 --json',
    ],
  },
  mcp: {
    summary: 'Expõe servidor MCP read-only opt-in zero-dependências sobre stdio JSON-RPC 2.0.',
    usage: 'aether mcp <subcomando> [opções]',
    commands: [
      {
        usage: 'serve --read-only',
        description: 'Inicia servidor MCP read-only via stdin/stdout expondo exclusivamente ctx_read e output_restore',
      },
    ],
    options: [
      { flags: '--json', description: 'Emite saída estruturada em JSON puro em stdout' },
      { flags: '-h, --help', description: 'Exibe a ajuda do grupo mcp' },
    ],
    examples: [
      'aether mcp serve --read-only --workspace ws-01 --project proj-a --root ./repo',
    ],
  },
  'mcp serve': {
    summary: 'Inicia servidor MCP read-only efêmero via stdio JSON-RPC 2.0 (encerra limpo em EOF).',
    usage: 'aether mcp serve --read-only --workspace <id> --project <id> [opções]',
    options: [
      { flags: '--read-only', description: 'Guarda opt-in obrigatória (omitir retorna exit 2 imediatamente)' },
      { flags: '--workspace <id>', description: 'Identificador de workspace fixado no startup (obrigatório)' },
      { flags: '--project <id>', description: 'Identificador de projeto fixado no startup (obrigatório)' },
      { flags: '--role <role>', description: 'Papel do agente fixado no startup (default: builder)' },
      { flags: '--root <dir>', description: 'Diretório raiz fixado no startup para ctx_read (default: cwd)' },
      { flags: '--db <path>', description: 'Caminho do banco SQLite WAL para output_restore (default: .aether/aether.db)' },
      { flags: '--blob-dir <dir>', description: 'Diretório do Blob Store SHA-256 para output_restore (default: .aether/blobs)' },
      { flags: '--timeout-ms <ms>', description: 'Teto máximo de timeout_ms para ctx_read (1..60000, default: 2000)' },
      { flags: '--max-tokens <n>', description: 'Teto máximo de max_tokens para ctx_read (16..200000, default: 4096)' },
      { flags: '-h, --help', description: 'Exibe a ajuda do comando mcp serve' },
    ],
    examples: [
      'aether mcp serve --read-only --workspace ws-01 --project proj-a --root ./repo --db .aether/aether.db --blob-dir .aether/blobs',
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
    case 'output':
      return 'output';
    case 'output offload':
      return 'output offload';
    case 'output filter':
      return 'output filter';
    case 'output restore':
      return 'output restore';
    case 'output gc':
      return 'output gc';
    case 'window':
      return 'window';
    case 'window inspect':
      return 'window inspect';
    case 'window maintain':
      return 'window maintain';
    case 'session':
      return 'session';
    case 'session checkpoint':
      return 'session checkpoint';
    case 'session restore':
      return 'session restore';
    case 'benchmark':
      return 'benchmark';
    case 'benchmark run':
      return 'benchmark run';
    case 'ctx':
      return 'ctx';
    case 'ctx read':
      return 'ctx read';
    case 'mcp':
      return 'mcp';
    case 'mcp serve':
      return 'mcp serve';
    case 'host':
    case 'host detect':
    case 'host plan':
    case 'host install':
    case 'host status':
    case 'host uninstall':
    case 'hook':
    case 'hook run':
      return normalized;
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
