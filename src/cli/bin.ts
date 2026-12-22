#!/usr/bin/env node
import { EXIT_CODES, ProcessError } from '../contracts/exit-codes.js';
import { runCli } from './index.js';

const MAX_STDIN_BYTES = 10 * 1024 * 1024;

async function readStdinWithCap(): Promise<string> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of process.stdin) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), 'utf8');
    total += buf.length;
    if (total > MAX_STDIN_BYTES) {
      throw new ProcessError(
        EXIT_CODES.INVALID_SCHEMA_OR_ARGS,
        'INVALID_SCHEMA_OR_ARGS',
        `Payload via stdin excede o limite máximo de ${MAX_STDIN_BYTES} bytes.`,
      );
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks).toString('utf8');
}

const exitCode = await runCli(process.argv.slice(2), {
  writeStdout: (chunk: string) => {
    process.stdout.write(chunk);
  },
  writeStderr: (chunk: string) => {
    process.stderr.write(chunk);
  },
  readStdin: readStdinWithCap,
});

process.exitCode = exitCode;
