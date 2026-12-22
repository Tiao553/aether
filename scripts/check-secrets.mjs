import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';

const MAX_SCAN_BYTES = 2 * 1024 * 1024;
const ENV_FILE_PATTERN = /(^|[\\/])\.env(\..+)?$/i;

const SECRET_PATTERNS = [
  { id: 'private-key-header', regex: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { id: 'aws-access-key-id', regex: /\bAKIA[0-9A-Z]{16}\b/ },
  { id: 'github-classic-token', regex: /\bghp_[A-Za-z0-9]{36}\b/ },
  { id: 'github-fine-grained-token', regex: /\bgithub_pat_[A-Za-z0-9_]{22,}\b/ },
  { id: 'slack-token', regex: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/ },
  { id: 'google-api-key', regex: /\bAIza[0-9A-Za-z\-_]{35}\b/ },
  { id: 'openai-style-key', regex: /\bsk-[A-Za-z0-9]{20,}\b/ },
];

function isBinary(buffer) {
  const sampleLength = Math.min(buffer.length, 8192);
  for (let i = 0; i < sampleLength; i += 1) {
    if (buffer[i] === 0) {
      return true;
    }
  }
  return false;
}

const files = process.argv.slice(2);
const findings = [];

for (const fileArg of files) {
  const normalized = fileArg.replace(/\\/g, '/');
  if (ENV_FILE_PATTERN.test(normalized) && !normalized.endsWith('.env.example')) {
    findings.push({ file: normalized, line: 0, rule: 'env-file-committed' });
    continue;
  }

  let stat;
  try {
    stat = statSync(fileArg);
  } catch {
    continue;
  }
  if (!stat.isFile() || stat.size > MAX_SCAN_BYTES) {
    continue;
  }

  const buffer = readFileSync(fileArg);
  if (isBinary(buffer)) {
    continue;
  }

  const lines = buffer.toString('utf8').split(/\r?\n/);
  for (let idx = 0; idx < lines.length; idx += 1) {
    const line = lines[idx] ?? '';
    if (line.includes('secret-scan:ignore')) {
      continue;
    }
    for (const pattern of SECRET_PATTERNS) {
      if (pattern.regex.test(line)) {
        findings.push({ file: normalized, line: idx + 1, rule: pattern.id });
      }
    }
  }
}

if (findings.length > 0) {
  process.stderr.write('[check-secrets] Possíveis segredos detectados (valores omitidos):\n');
  for (const item of findings) {
    const loc = item.line > 0 ? `${item.file}:${item.line}` : item.file;
    process.stderr.write(`  - ${loc} [${item.rule}]\n`);
  }
  process.exit(1);
}
