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
          [{ supported: ['doctor', 'describe', 'contracts', 'contracts list', 'contracts validate', 'context', 'context admit', 'version', 'help'] }],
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
          'Uso esperado: aether context admit <request-file|-> [--db <path>] [--fixtures-dir <path>] [--candidates <file>] [--json]',
        );
      }

      const { runContextAdmit } = await import('./commands/context-admit.js');
      const projection = await runContextAdmit(
        {
          requestPath,
          ...(values.db !== undefined ? { dbPath: values.db } : {}),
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

    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      `Comando desconhecido ou ausente: ${command ?? '(nenhum)'}`,
      [{ supported: ['doctor', 'describe', 'contracts list', 'contracts validate', 'context admit', 'version', 'help'] }],
    );
  }, io);
}
