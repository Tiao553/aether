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

    if (command === 'doctor') {
      const { values } = parseArgs({
        args: argv.slice(1),
        options: {
          json: { type: 'boolean', default: false },
          'strict-compile': { type: 'boolean', default: false },
        },
        strict: true,
        allowPositionals: false,
      });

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
          json: { type: 'boolean', default: false },
        },
        strict: true,
        allowPositionals: false,
      });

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
      if (argv[1] !== 'validate') {
        throw new ProcessError(
          EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
          'INVALID_SCHEMA_OR_ARGS',
          `Subcomando de "contracts" inválido ou ausente: ${argv[1] ?? '(nenhum)'}`,
          [{ supported: ['contracts validate'] }],
        );
      }

      const { values, positionals } = parseArgs({
        args: argv.slice(2),
        options: {
          schema: { type: 'string' },
          json: { type: 'boolean', default: false },
        },
        strict: true,
        allowPositionals: true,
      });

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

    throw new ProcessError(
      EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
      'INVALID_SCHEMA_OR_ARGS',
      `Comando desconhecido ou ausente: ${command ?? '(nenhum)'}`,
      [{ supported: ['doctor', 'describe', 'contracts validate'] }],
    );
  }, io);
}
