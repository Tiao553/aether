import { parseArgs } from 'node:util';
import {
  DomainDecisionError,
  EXIT_CODES,
  ProcessError,
  formatProcessError,
  type ExitCode,
} from '../contracts/exit-codes.js';
import { resolvePackageRoot } from '../contracts/registry.js';

export interface CliIO {
  readonly writeStdout: (chunk: string) => void;
  readonly writeStderr: (chunk: string) => void;
  readonly readStdin?: () => Promise<string>;
}

function isParseArgsError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  const code = (err as { readonly code?: unknown }).code;
  return typeof code === 'string' && code.startsWith('ERR_PARSE_ARGS_');
}

export async function executeCliAction(
  action: () => Promise<ExitCode>,
  io: CliIO,
): Promise<ExitCode> {
  try {
    return await action();
  } catch (err: unknown) {
    if (err instanceof DomainDecisionError) {
      io.writeStdout(`${JSON.stringify(err.payload)}\n`);
      return err.exitCode;
    }

    if (isParseArgsError(err)) {
      const message = err instanceof Error ? err.message : String(err);
      const wrapped = new ProcessError(
        EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
        'INVALID_SCHEMA_OR_ARGS',
        message,
      );
      io.writeStderr(`${JSON.stringify(formatProcessError(wrapped))}\n`);
      return wrapped.exitCode;
    }

    if (err instanceof ProcessError) {
      io.writeStderr(`${JSON.stringify(formatProcessError(err))}\n`);
      return err.exitCode;
    }

    const message = err instanceof Error ? err.message : String(err);
    const operational = new ProcessError(
      EXIT_CODES.OPERATIONAL_FAILURE,
      'OPERATIONAL_FAILURE',
      message,
    );
    io.writeStderr(`${JSON.stringify(formatProcessError(operational))}\n`);
    return operational.exitCode;
  }
}

export async function runCli(
  argv: readonly string[],
  io: CliIO,
  rootDir: string = resolvePackageRoot(),
): Promise<ExitCode> {
  return executeCliAction(async () => {
    const command = argv[0];

    if (argv.length === 0 || command === '--help' || command === '-h') {
      const { values } = parseArgs({
        args: argv,
        options: {
          help: { type: 'boolean', short: 'h', default: false },
          json: { type: 'boolean', default: false },
        },
        strict: true,
        allowPositionals: false,
      });

      const { buildHelpReport, formatHelpText } = await import('./commands/help.js');
      if (values.json) {
        io.writeStdout(`${JSON.stringify(buildHelpReport('root', rootDir))}\n`);
      } else {
        io.writeStdout(formatHelpText('root', rootDir));
      }
      return EXIT_CODES.OK;
    }

    if (command === '--version' || command === '-v' || command === '-V' || command === 'version') {
      const { values } = parseArgs({
        args: command === 'version' ? argv.slice(1) : argv,
        options: {
          version: { type: 'boolean', short: 'v', default: false },
          V: { type: 'boolean', short: 'V', default: false },
          help: { type: 'boolean', short: 'h', default: false },
          json: { type: 'boolean', default: false },
        },
        strict: true,
        allowPositionals: false,
      });

      const { buildHelpReport, buildVersionReport, formatHelpText, formatVersionText } =
        await import('./commands/help.js');
      if (values.help) {
        if (values.json) {
          io.writeStdout(`${JSON.stringify(buildHelpReport('version', rootDir))}\n`);
        } else {
          io.writeStdout(formatHelpText('version', rootDir));
        }
        return EXIT_CODES.OK;
      }

      const report = buildVersionReport(rootDir);
      if (values.json) {
        io.writeStdout(`${JSON.stringify(report)}\n`);
      } else {
        io.writeStdout(formatVersionText(report));
      }
      return EXIT_CODES.OK;
    }

    if (command === 'help') {
      const { values, positionals } = parseArgs({
        args: argv.slice(1),
        options: {
          help: { type: 'boolean', short: 'h', default: false },
          json: { type: 'boolean', default: false },
        },
        strict: true,
        allowPositionals: true,
      });

      const { buildHelpReport, formatHelpText, resolveHelpTopic } =
        await import('./commands/help.js');
      const topic = values.help ? 'help' : resolveHelpTopic(positionals);
      if (!topic) {
        throw new ProcessError(
          EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
          'INVALID_SCHEMA_OR_ARGS',
          `Tópico de ajuda desconhecido: ${positionals.join(' ')}`,
          [
            {
              supported: [
                'doctor',
                'describe',
                'contracts',
                'contracts list',
                'contracts validate',
                'context',
                'context admit',
                'output',
                'output offload',
                'output filter',
                'output restore',
                'window',
                'window inspect',
                'window maintain',
                'session',
                'session checkpoint',
                'session restore',
                'benchmark',
                'benchmark run',
                'version',
                'help',
              ],
            },
          ],
        );
      }

      if (values.json) {
        io.writeStdout(`${JSON.stringify(buildHelpReport(topic, rootDir))}\n`);
      } else {
        io.writeStdout(formatHelpText(topic, rootDir));
      }
      return EXIT_CODES.OK;
    }

    if (command === 'doctor') {
      const { values } = parseArgs({
        args: argv.slice(1),
        options: {
          help: { type: 'boolean', short: 'h', default: false },
          json: { type: 'boolean', default: false },
          'strict-compile': { type: 'boolean', default: false },
        },
        strict: true,
        allowPositionals: false,
      });

      if (values.help) {
        const { buildHelpReport, formatHelpText } = await import('./commands/help.js');
        if (values.json) {
          io.writeStdout(`${JSON.stringify(buildHelpReport('doctor', rootDir))}\n`);
        } else {
          io.writeStdout(formatHelpText('doctor', rootDir));
        }
        return EXIT_CODES.OK;
      }

      const { runDoctor } = await import('./commands/doctor.js');
      const report = await runDoctor(rootDir, {
        strictCompile: values['strict-compile'],
      });
      if (values.json) {
        io.writeStdout(`${JSON.stringify(report)}\n`);
      } else {
        io.writeStdout(`${JSON.stringify(report, null, 2)}\n`);
      }
      return EXIT_CODES.OK;
    }

    if (command === 'describe') {
      const { values } = parseArgs({
        args: argv.slice(1),
        options: {
          help: { type: 'boolean', short: 'h', default: false },
          json: { type: 'boolean', default: false },
        },
        strict: true,
        allowPositionals: false,
      });

      if (values.help) {
        const { buildHelpReport, formatHelpText } = await import('./commands/help.js');
        if (values.json) {
          io.writeStdout(`${JSON.stringify(buildHelpReport('describe', rootDir))}\n`);
        } else {
          io.writeStdout(formatHelpText('describe', rootDir));
        }
        return EXIT_CODES.OK;
      }

      const { runDescribe } = await import('./commands/describe.js');
      const report = runDescribe(rootDir);
      if (values.json) {
        io.writeStdout(`${JSON.stringify(report)}\n`);
      } else {
        io.writeStdout(`${JSON.stringify(report, null, 2)}\n`);
      }
      return EXIT_CODES.OK;
    }

    if (command === 'contracts') {
      const subcommand = argv[1];

      if (argv.length === 1 || subcommand === '--help' || subcommand === '-h') {
        const { values } = parseArgs({
          args: argv.slice(1),
          options: {
            help: { type: 'boolean', short: 'h', default: false },
            json: { type: 'boolean', default: false },
          },
          strict: true,
          allowPositionals: false,
        });

        const { buildHelpReport, formatHelpText } = await import('./commands/help.js');
        if (values.json) {
          io.writeStdout(`${JSON.stringify(buildHelpReport('contracts', rootDir))}\n`);
        } else {
          io.writeStdout(formatHelpText('contracts', rootDir));
        }
        return EXIT_CODES.OK;
      }

      if (subcommand === 'list') {
        const { values } = parseArgs({
          args: argv.slice(2),
          options: {
            help: { type: 'boolean', short: 'h', default: false },
            json: { type: 'boolean', default: false },
          },
          strict: true,
          allowPositionals: false,
        });

        const {
          buildContractsListReport,
          buildHelpReport,
          formatContractsListText,
          formatHelpText,
        } = await import('./commands/help.js');
        if (values.help) {
          if (values.json) {
            io.writeStdout(`${JSON.stringify(buildHelpReport('contracts list', rootDir))}\n`);
          } else {
            io.writeStdout(formatHelpText('contracts list', rootDir));
          }
          return EXIT_CODES.OK;
        }

        const report = buildContractsListReport(rootDir);
        if (values.json) {
          io.writeStdout(`${JSON.stringify(report)}\n`);
        } else {
          io.writeStdout(formatContractsListText(report));
        }
        return EXIT_CODES.OK;
      }

      if (subcommand !== 'validate') {
        throw new ProcessError(
          EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
          'INVALID_SCHEMA_OR_ARGS',
          `Subcomando de "contracts" inválido ou ausente: ${subcommand ?? '(nenhum)'}`,
          [{ supported: ['contracts list', 'contracts validate'] }],
        );
      }

      const { values, positionals } = parseArgs({
        args: argv.slice(2),
        options: {
          help: { type: 'boolean', short: 'h', default: false },
          schema: { type: 'string' },
          json: { type: 'boolean', default: false },
        },
        strict: true,
        allowPositionals: true,
      });

      if (values.help) {
        const { buildHelpReport, formatHelpText } = await import('./commands/help.js');
        if (values.json) {
          io.writeStdout(`${JSON.stringify(buildHelpReport('contracts validate', rootDir))}\n`);
        } else {
          io.writeStdout(formatHelpText('contracts validate', rootDir));
        }
        return EXIT_CODES.OK;
      }

      const filePath = positionals[0];
      if (!filePath || positionals.length > 1) {
        throw new ProcessError(
          EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
          'INVALID_SCHEMA_OR_ARGS',
          'Uso esperado: aether contracts validate <file> --schema <id> [--json]',
        );
      }

      const { runContractsValidate } = await import('./commands/contracts-validate.js');
      const report = runContractsValidate(
        {
          filePath,
          schemaId: values.schema ?? '',
        },
        rootDir,
      );

      if (values.json) {
        io.writeStdout(`${JSON.stringify(report)}\n`);
      } else {
        io.writeStdout(`${JSON.stringify(report, null, 2)}\n`);
      }
      return EXIT_CODES.OK;
    }

    if (command === 'context') {
      const subcommand = argv[1];

      if (argv.length === 1 || subcommand === '--help' || subcommand === '-h') {
        const { values } = parseArgs({
          args: argv.slice(1),
          options: {
            help: { type: 'boolean', short: 'h', default: false },
            json: { type: 'boolean', default: false },
          },
          strict: true,
          allowPositionals: false,
        });

        const { buildHelpReport, formatHelpText } = await import('./commands/help.js');
        if (values.json) {
          io.writeStdout(`${JSON.stringify(buildHelpReport('context', rootDir))}\n`);
        } else {
          io.writeStdout(formatHelpText('context', rootDir));
        }
        return EXIT_CODES.OK;
      }

      if (subcommand !== 'admit') {
        throw new ProcessError(
          EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
          'INVALID_SCHEMA_OR_ARGS',
          `Subcomando de "context" inválido ou ausente: ${subcommand ?? '(nenhum)'}`,
          [{ supported: ['context admit'] }],
        );
      }

      const { values, positionals } = parseArgs({
        args: argv.slice(2),
        options: {
          help: { type: 'boolean', short: 'h', default: false },
          db: { type: 'string' },
          'providers-dir': { type: 'string' },
          'fixtures-dir': { type: 'string' },
          candidates: { type: 'string' },
          json: { type: 'boolean', default: false },
        },
        strict: true,
        allowPositionals: true,
      });

      if (values.help) {
        const { buildHelpReport, formatHelpText } = await import('./commands/help.js');
        if (values.json) {
          io.writeStdout(`${JSON.stringify(buildHelpReport('context admit', rootDir))}\n`);
        } else {
          io.writeStdout(formatHelpText('context admit', rootDir));
        }
        return EXIT_CODES.OK;
      }

      const requestPath = positionals[0];
      if (!requestPath || positionals.length > 1) {
        throw new ProcessError(
          EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
          'INVALID_SCHEMA_OR_ARGS',
          'Uso esperado: aether context admit <request-file|-> [--providers-dir <path>] [--db <path>] [--fixtures-dir <path>] [--candidates <file>] [--json]',
        );
      }

      const { runContextAdmit } = await import('./commands/context-admit.js');
      const projection = await runContextAdmit(
        {
          requestPath,
          ...(values.db !== undefined ? { dbPath: values.db } : {}),
          ...(values['providers-dir'] !== undefined
            ? { providersDir: values['providers-dir'] }
            : {}),
          ...(values['fixtures-dir'] !== undefined ? { fixturesDir: values['fixtures-dir'] } : {}),
          ...(values.candidates !== undefined ? { candidatesPath: values.candidates } : {}),
          ...(io.readStdin !== undefined ? { readStdin: io.readStdin } : {}),
        },
        rootDir,
      );

      if (values.json) {
        io.writeStdout(`${JSON.stringify(projection)}\n`);
      } else {
        io.writeStdout(`${JSON.stringify(projection, null, 2)}\n`);
      }
      return EXIT_CODES.OK;
    }

    if (command === 'output') {
      const subcommand = argv[1];

      if (argv.length === 1 || subcommand === '--help' || subcommand === '-h') {
        const { values } = parseArgs({
          args: argv.slice(1),
          options: {
            help: { type: 'boolean', short: 'h', default: false },
            json: { type: 'boolean', default: false },
          },
          strict: true,
          allowPositionals: false,
        });
        const { buildHelpReport, formatHelpText } = await import('./commands/help.js');
        if (values.json) {
          io.writeStdout(`${JSON.stringify(buildHelpReport('output', rootDir))}\n`);
        } else {
          io.writeStdout(formatHelpText('output', rootDir));
        }
        return EXIT_CODES.OK;
      }

      if (subcommand === 'offload') {
        const { values, positionals } = parseArgs({
          args: argv.slice(2),
          options: {
            help: { type: 'boolean', short: 'h', default: false },
            workspace: { type: 'string' },
            project: { type: 'string' },
            role: { type: 'string' },
            session: { type: 'string' },
            cwd: { type: 'string' },
            command: { type: 'string' },
            'exit-code': { type: 'string' },
            db: { type: 'string' },
            'blob-dir': { type: 'string' },
            json: { type: 'boolean', default: false },
          },
          strict: true,
          allowPositionals: true,
        });
        if (values.help) {
          const { buildHelpReport, formatHelpText } = await import('./commands/help.js');
          if (values.json) {
            io.writeStdout(`${JSON.stringify(buildHelpReport('output offload', rootDir))}\n`);
          } else {
            io.writeStdout(formatHelpText('output offload', rootDir));
          }
          return EXIT_CODES.OK;
        }
        const sourcePath = positionals[0];
        if (!sourcePath || positionals.length > 1) {
          throw new ProcessError(
            EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
            'INVALID_SCHEMA_OR_ARGS',
            'Uso esperado: aether output offload <file|-> [--workspace <id>] [--project <id>] [--session <id>] [--db <path>] [--blob-dir <path>] [--json]',
          );
        }
        const { runOutputOffload } = await import('./commands/output.js');
        const report = await runOutputOffload({
          sourcePath,
          workspace: values.workspace,
          project: values.project,
          role: values.role,
          session: values.session,
          cwd: values.cwd,
          command: values.command,
          exitCode: values['exit-code'],
          dbPath: values.db,
          blobDir: values['blob-dir'],
          readStdin: io.readStdin,
        });
        io.writeStdout(values.json ? `${JSON.stringify(report)}\n` : `${JSON.stringify(report, null, 2)}\n`);
        return EXIT_CODES.OK;
      }

      if (subcommand === 'filter') {
        const { values, positionals } = parseArgs({
          args: argv.slice(2),
          options: {
            help: { type: 'boolean', short: 'h', default: false },
            engine: { type: 'string', multiple: true },
            snip: { type: 'boolean', default: false },
            rtk: { type: 'boolean', default: false },
            workspace: { type: 'string' },
            project: { type: 'string' },
            role: { type: 'string' },
            session: { type: 'string' },
            cwd: { type: 'string' },
            command: { type: 'string' },
            'exit-code': { type: 'string' },
            db: { type: 'string' },
            'blob-dir': { type: 'string' },
            json: { type: 'boolean', default: false },
          },
          strict: true,
          allowPositionals: true,
        });
        if (values.help) {
          const { buildHelpReport, formatHelpText } = await import('./commands/help.js');
          if (values.json) {
            io.writeStdout(`${JSON.stringify(buildHelpReport('output filter', rootDir))}\n`);
          } else {
            io.writeStdout(formatHelpText('output filter', rootDir));
          }
          return EXIT_CODES.OK;
        }
        const sourceOrUri = positionals[0];
        if (!sourceOrUri || positionals.length > 1) {
          throw new ProcessError(
            EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
            'INVALID_SCHEMA_OR_ARGS',
            'Uso esperado: aether output filter <file|-|artifact_uri> [--engine <snip|rtk> | --snip | --rtk] [--db <path>] [--blob-dir <path>] [--json]',
          );
        }
        const { runOutputFilter } = await import('./commands/output.js');
        const report = await runOutputFilter({
          sourceOrUri,
          engineSelection: {
            engines: values.engine,
            snip: values.snip,
            rtk: values.rtk,
          },
          workspace: values.workspace,
          project: values.project,
          role: values.role,
          session: values.session,
          cwd: values.cwd,
          command: values.command,
          exitCode: values['exit-code'],
          dbPath: values.db,
          blobDir: values['blob-dir'],
          readStdin: io.readStdin,
        });
        io.writeStdout(values.json ? `${JSON.stringify(report)}\n` : `${JSON.stringify(report, null, 2)}\n`);
        return EXIT_CODES.OK;
      }

      if (subcommand === 'restore') {
        const { values, positionals } = parseArgs({
          args: argv.slice(2),
          options: {
            help: { type: 'boolean', short: 'h', default: false },
            query: { type: 'string' },
            limit: { type: 'string' },
            workspace: { type: 'string' },
            project: { type: 'string' },
            role: { type: 'string' },
            session: { type: 'string' },
            db: { type: 'string' },
            'blob-dir': { type: 'string' },
            json: { type: 'boolean', default: false },
          },
          strict: true,
          allowPositionals: true,
        });
        if (values.help) {
          const { buildHelpReport, formatHelpText } = await import('./commands/help.js');
          if (values.json) {
            io.writeStdout(`${JSON.stringify(buildHelpReport('output restore', rootDir))}\n`);
          } else {
            io.writeStdout(formatHelpText('output restore', rootDir));
          }
          return EXIT_CODES.OK;
        }
        if (positionals.length > 1) {
          throw new ProcessError(
            EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
            'INVALID_SCHEMA_OR_ARGS',
            'Uso esperado: aether output restore [artifact_uri] [--query <termo>] [--db <path>] [--blob-dir <path>] [--json]',
          );
        }
        const { runOutputRestore } = await import('./commands/output.js');
        const report = runOutputRestore({
          artifactUri: positionals[0],
          query: values.query,
          limit: values.limit,
          workspace: values.workspace,
          project: values.project,
          role: values.role,
          session: values.session,
          dbPath: values.db,
          blobDir: values['blob-dir'],
        });
        io.writeStdout(values.json ? `${JSON.stringify(report)}\n` : `${JSON.stringify(report, null, 2)}\n`);
        return EXIT_CODES.OK;
      }

      throw new ProcessError(
        EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
        'INVALID_SCHEMA_OR_ARGS',
        `Subcomando de "output" inválido ou ausente: ${subcommand ?? '(nenhum)'}`,
        [{ supported: ['output offload', 'output filter', 'output restore'] }],
      );
    }

    if (command === 'window') {
      const subcommand = argv[1];

      if (argv.length === 1 || subcommand === '--help' || subcommand === '-h') {
        const { values } = parseArgs({
          args: argv.slice(1),
          options: {
            help: { type: 'boolean', short: 'h', default: false },
            json: { type: 'boolean', default: false },
          },
          strict: true,
          allowPositionals: false,
        });
        const { buildHelpReport, formatHelpText } = await import('./commands/help.js');
        if (values.json) {
          io.writeStdout(`${JSON.stringify(buildHelpReport('window', rootDir))}\n`);
        } else {
          io.writeStdout(formatHelpText('window', rootDir));
        }
        return EXIT_CODES.OK;
      }

      if (subcommand === 'inspect') {
        const { values } = parseArgs({
          args: argv.slice(2),
          options: {
            help: { type: 'boolean', short: 'h', default: false },
            session: { type: 'string' },
            workspace: { type: 'string' },
            project: { type: 'string' },
            role: { type: 'string' },
            profile: { type: 'string' },
            'input-limit': { type: 'string' },
            'output-reserve': { type: 'string' },
            'lacuna-ratio': { type: 'string' },
            'safe-boundary': { type: 'boolean', default: false },
            db: { type: 'string' },
            json: { type: 'boolean', default: false },
          },
          strict: true,
          allowPositionals: false,
        });
        if (values.help) {
          const { buildHelpReport, formatHelpText } = await import('./commands/help.js');
          if (values.json) {
            io.writeStdout(`${JSON.stringify(buildHelpReport('window inspect', rootDir))}\n`);
          } else {
            io.writeStdout(formatHelpText('window inspect', rootDir));
          }
          return EXIT_CODES.OK;
        }
        const { runWindowInspect } = await import('./commands/window.js');
        const report = runWindowInspect({
          session: values.session ?? '',
          workspace: values.workspace,
          project: values.project,
          role: values.role,
          profilePath: values.profile,
          inputLimit: values['input-limit'],
          outputReserve: values['output-reserve'],
          lacunaRatio: values['lacuna-ratio'],
          safeBoundary: values['safe-boundary'],
          dbPath: values.db,
        });
        io.writeStdout(values.json ? `${JSON.stringify(report)}\n` : `${JSON.stringify(report, null, 2)}\n`);
        return EXIT_CODES.OK;
      }

      if (subcommand === 'maintain') {
        const { values } = parseArgs({
          args: argv.slice(2),
          options: {
            help: { type: 'boolean', short: 'h', default: false },
            session: { type: 'string' },
            'expected-revision': { type: 'string' },
            workspace: { type: 'string' },
            project: { type: 'string' },
            role: { type: 'string' },
            profile: { type: 'string' },
            'input-limit': { type: 'string' },
            'output-reserve': { type: 'string' },
            'lacuna-ratio': { type: 'string' },
            engine: { type: 'string', multiple: true },
            snip: { type: 'boolean', default: false },
            rtk: { type: 'boolean', default: false },
            'safe-boundary': { type: 'boolean', default: false },
            db: { type: 'string' },
            'blob-dir': { type: 'string' },
            json: { type: 'boolean', default: false },
          },
          strict: true,
          allowPositionals: false,
        });
        if (values.help) {
          const { buildHelpReport, formatHelpText } = await import('./commands/help.js');
          if (values.json) {
            io.writeStdout(`${JSON.stringify(buildHelpReport('window maintain', rootDir))}\n`);
          } else {
            io.writeStdout(formatHelpText('window maintain', rootDir));
          }
          return EXIT_CODES.OK;
        }
        const { runWindowMaintain } = await import('./commands/window.js');
        const report = await runWindowMaintain({
          session: values.session ?? '',
          expectedRevision: values['expected-revision'] ?? '',
          workspace: values.workspace,
          project: values.project,
          role: values.role,
          profilePath: values.profile,
          inputLimit: values['input-limit'],
          outputReserve: values['output-reserve'],
          lacunaRatio: values['lacuna-ratio'],
          engines: values.engine,
          snip: values.snip,
          rtk: values.rtk,
          safeBoundary: values['safe-boundary'],
          dbPath: values.db,
          blobDir: values['blob-dir'],
        });
        io.writeStdout(values.json ? `${JSON.stringify(report)}\n` : `${JSON.stringify(report, null, 2)}\n`);
        return EXIT_CODES.OK;
      }

      throw new ProcessError(
        EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
        'INVALID_SCHEMA_OR_ARGS',
        `Subcomando de "window" inválido ou ausente: ${subcommand ?? '(nenhum)'}`,
        [{ supported: ['window inspect', 'window maintain'] }],
      );
    }

    if (command === 'session') {
      const subcommand = argv[1];

      if (argv.length === 1 || subcommand === '--help' || subcommand === '-h') {
        const { values } = parseArgs({
          args: argv.slice(1),
          options: {
            help: { type: 'boolean', short: 'h', default: false },
            json: { type: 'boolean', default: false },
          },
          strict: true,
          allowPositionals: false,
        });
        const { buildHelpReport, formatHelpText } = await import('./commands/help.js');
        if (values.json) {
          io.writeStdout(`${JSON.stringify(buildHelpReport('session', rootDir))}\n`);
        } else {
          io.writeStdout(formatHelpText('session', rootDir));
        }
        return EXIT_CODES.OK;
      }

      if (subcommand === 'checkpoint' || subcommand === 'restore') {
        const { values, positionals } = parseArgs({
          args: argv.slice(2),
          options: {
            help: { type: 'boolean', short: 'h', default: false },
            db: { type: 'string' },
            now: { type: 'string' },
            'telemetry-path': { type: 'string' },
            json: { type: 'boolean', default: false },
          },
          strict: true,
          allowPositionals: true,
        });
        if (values.help) {
          const { buildHelpReport, formatHelpText } = await import('./commands/help.js');
          const topic = subcommand === 'checkpoint' ? 'session checkpoint' : 'session restore';
          if (values.json) {
            io.writeStdout(`${JSON.stringify(buildHelpReport(topic, rootDir))}\n`);
          } else {
            io.writeStdout(formatHelpText(topic, rootDir));
          }
          return EXIT_CODES.OK;
        }
        const payloadPath = positionals[0];
        if (!payloadPath || positionals.length > 1) {
          throw new ProcessError(
            EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
            'INVALID_SCHEMA_OR_ARGS',
            `Uso esperado: aether session ${subcommand} <payload-file|-> [--db <path>] [--now <iso>] [--telemetry-path <path>] [--json]`,
          );
        }
        const { runSessionCheckpoint, runSessionRestore } = await import('./commands/session.js');
        const report =
          subcommand === 'checkpoint'
            ? await runSessionCheckpoint(
                {
                  payloadPath,
                  dbPath: values.db,
                  now: values.now,
                  telemetryPath: values['telemetry-path'],
                  readStdin: io.readStdin,
                },
                rootDir,
              )
            : await runSessionRestore(
                {
                  payloadPath,
                  dbPath: values.db,
                  now: values.now,
                  telemetryPath: values['telemetry-path'],
                  readStdin: io.readStdin,
                },
                rootDir,
              );
        io.writeStdout(
          values.json ? `${JSON.stringify(report)}\n` : `${JSON.stringify(report, null, 2)}\n`,
        );
        return EXIT_CODES.OK;
      }

      throw new ProcessError(
        EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
        'INVALID_SCHEMA_OR_ARGS',
        `Subcomando de "session" inválido ou ausente: ${subcommand ?? '(nenhum)'}`,
        [{ supported: ['session checkpoint', 'session restore'] }],
      );
    }

    if (command === 'benchmark') {
      const subcommand = argv[1];

      if (argv.length === 1 || subcommand === '--help' || subcommand === '-h') {
        const { values } = parseArgs({
          args: argv.slice(1),
          options: {
            help: { type: 'boolean', short: 'h', default: false },
            json: { type: 'boolean', default: false },
          },
          strict: true,
          allowPositionals: false,
        });
        const { buildHelpReport, formatHelpText } = await import('./commands/help.js');
        if (values.json) {
          io.writeStdout(`${JSON.stringify(buildHelpReport('benchmark', rootDir))}\n`);
        } else {
          io.writeStdout(formatHelpText('benchmark', rootDir));
        }
        return EXIT_CODES.OK;
      }

      if (subcommand !== 'run') {
        throw new ProcessError(
          EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
          'INVALID_SCHEMA_OR_ARGS',
          `Subcomando de "benchmark" inválido ou ausente: ${subcommand ?? '(nenhum)'}`,
          [{ supported: ['benchmark run'] }],
        );
      }

      const { values } = parseArgs({
        args: argv.slice(2),
        options: {
          help: { type: 'boolean', short: 'h', default: false },
          'fixtures-dir': { type: 'string' },
          'workload-dir': { type: 'string' },
          now: { type: 'string' },
          'telemetry-path': { type: 'string' },
          output: { type: 'string' },
          comparative: { type: 'boolean', default: false },
          json: { type: 'boolean', default: false },
        },
        strict: true,
        allowPositionals: false,
      });
      if (values.help) {
        const { buildHelpReport, formatHelpText } = await import('./commands/help.js');
        if (values.json) {
          io.writeStdout(`${JSON.stringify(buildHelpReport('benchmark run', rootDir))}\n`);
        } else {
          io.writeStdout(formatHelpText('benchmark run', rootDir));
        }
        return EXIT_CODES.OK;
      }

      const { runBenchmarkCli } = await import('./commands/benchmark.js');
      const report = await runBenchmarkCli(
        {
          fixturesDir: values['fixtures-dir'],
          workloadDir: values['workload-dir'],
          now: values.now,
          telemetryPath: values['telemetry-path'],
          outputPath: values.output,
          comparative: values.comparative,
        },
        rootDir,
      );
      io.writeStdout(
        values.json ? `${JSON.stringify(report)}\n` : `${JSON.stringify(report, null, 2)}\n`,
      );
      return EXIT_CODES.OK;
    }

    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      `Comando desconhecido ou ausente: ${command ?? '(nenhum)'}`,
      [
        {
          supported: [
            'doctor',
            'describe',
            'contracts list',
            'contracts validate',
            'context admit',
            'output offload',
            'output filter',
            'output restore',
            'window inspect',
            'window maintain',
            'session checkpoint',
            'session restore',
            'benchmark run',
            'version',
            'help',
          ],
        },
      ],
    );
  }, io);
}
