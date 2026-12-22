import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CHANGELOG_PATH = path.join(ROOT_DIR, 'CHANGELOG.md');

const VALID_SECTIONS = new Set(['Added', 'Changed', 'Deprecated', 'Removed', 'Fixed', 'Security']);
const SEMVER_REGEX = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const RELEASE_HEADING_REGEX = /^## \[(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\] - (\d{4}-\d{2}-\d{2})$/;
const CONVENTIONAL_REGEX = /^([a-z]+)(?:\(([^)]+)\))?(!)?:\s+(.+)$/;
const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function validateChangelog() {
  let content;
  try {
    content = readFileSync(CHANGELOG_PATH, 'utf8');
  } catch (err) {
    process.stderr.write(`[changelog] Falha ao ler CHANGELOG.md: ${String(err)}\n`);
    process.exit(2);
  }

  const lines = content.split(/\r?\n/);
  const errors = [];

  if ((lines[0] ?? '').trim() !== '# Changelog') {
    errors.push('Linha 1 deve começar exatamente com "# Changelog".');
  }

  let hasUnreleased = false;
  let inVersionBlock = false;
  const seenVersions = new Set();

  for (let i = 0; i < lines.length; i += 1) {
    const line = (lines[i] ?? '').trimEnd();
    if (line === '## [Unreleased]') {
      if (hasUnreleased) {
        errors.push(`Linha ${i + 1}: seção "## [Unreleased]" duplicada.`);
      }
      hasUnreleased = true;
      inVersionBlock = true;
      continue;
    }

    if (line.startsWith('## [')) {
      const match = RELEASE_HEADING_REGEX.exec(line);
      if (!match) {
        errors.push(
          `Linha ${i + 1}: cabeçalho de versão inválido ("${line}"). Esperado: "## [X.Y.Z(-prerelease)] - YYYY-MM-DD".`,
        );
        inVersionBlock = false;
        continue;
      }
      const version = match[1];
      if (seenVersions.has(version)) {
        errors.push(`Linha ${i + 1}: versão duplicada "${version}".`);
      }
      seenVersions.add(version);
      inVersionBlock = true;
      continue;
    }

    if (inVersionBlock && line.startsWith('### ')) {
      const section = line.slice(4).trim();
      if (!VALID_SECTIONS.has(section)) {
        errors.push(
          `Linha ${i + 1}: subseção inválida "### ${section}". Permitidas: ${[...VALID_SECTIONS].join(', ')}.`,
        );
      }
    }
  }

  if (!hasUnreleased) {
    errors.push('Seção obrigatória "## [Unreleased]" ausente.');
  }

  if (errors.length > 0) {
    process.stderr.write('[changelog] CHANGELOG.md inválido (Keep a Changelog 1.1.0 + SemVer):\n');
    for (const error of errors) {
      process.stderr.write(`  - ${error}\n`);
    }
    process.exit(2);
  }

  process.stdout.write(`[changelog] OK (${seenVersions.size} versão(ões) validada(s)).\n`);
}

function getCommitsSinceLatestTag() {
  let rangeArgs = [];
  let baseRef = null;
  try {
    const tag = execFileSync('git', ['describe', '--tags', '--abbrev=0'], {
      cwd: ROOT_DIR,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (tag) {
      baseRef = tag;
      rangeArgs = [`${tag}..HEAD`];
    }
  } catch {
    baseRef = null;
  }

  const format = '%H%x1f%s%x1f%b%x1e';
  const raw = execFileSync('git', ['log', ...rangeArgs, `--format=${format}`], {
    cwd: ROOT_DIR,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const commits = raw
    .split('\x1e')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const [hash = '', subject = '', body = ''] = entry.split('\x1f');
      return { shortHash: hash.slice(0, 7), subject: subject.trim(), body: body.trim() };
    });

  return { baseRef, commits };
}

function draftChangelog() {
  const { baseRef, commits } = getCommitsSinceLatestTag();
  const buckets = {
    Added: [],
    Changed: [],
    Deprecated: [],
    Removed: [],
    Fixed: [],
    Security: [],
  };

  for (const commit of commits) {
    const match = CONVENTIONAL_REGEX.exec(commit.subject);
    if (!match) {
      buckets.Changed.push(`- ${commit.subject} (\`${commit.shortHash}\`)`);
      continue;
    }
    const [, type = '', scope = '', bang = '', desc = ''] = match;
    const isBreaking = bang === '!' || /^BREAKING[ -]CHANGE:/m.test(commit.body);
    const prefix = isBreaking ? '**BREAKING:** ' : '';
    const scopeLabel = scope ? `**${scope}:** ` : '';
    const entry = `- ${prefix}${scopeLabel}${desc} (\`${commit.shortHash}\`)`;

    switch (type) {
      case 'feat':
        buckets.Added.push(entry);
        break;
      case 'fix':
        buckets.Fixed.push(entry);
        break;
      case 'revert':
        buckets.Removed.push(entry);
        break;
      default:
        buckets.Changed.push(entry);
        break;
    }
  }

  const header = baseRef ? `## [Unreleased] *(commits desde \`${baseRef}\`)*` : '## [Unreleased]';
  const lines = [header, ''];
  let count = 0;

  for (const section of Object.keys(buckets)) {
    const items = buckets[section];
    if (items.length === 0) {
      continue;
    }
    count += items.length;
    lines.push(`### ${section}`, '', ...items, '');
  }

  if (count === 0) {
    lines.push('_(Nenhum commit novo desde a última tag.)_', '');
  }

  process.stdout.write(lines.join('\n'));
}

function releaseChangelog(version, dateArg) {
  if (!version || !SEMVER_REGEX.test(version)) {
    process.stderr.write(
      `[changelog] Versão SemVer inválida: "${version ?? ''}". Uso: node scripts/changelog.mjs --release <X.Y.Z> [--date YYYY-MM-DD]\n`,
    );
    process.exit(2);
  }

  const today = new Date().toISOString().slice(0, 10);
  const releaseDate = dateArg ?? today;
  if (!DATE_REGEX.test(releaseDate)) {
    process.stderr.write(`[changelog] Data inválida: "${releaseDate}". Esperado YYYY-MM-DD.\n`);
    process.exit(2);
  }

  const content = readFileSync(CHANGELOG_PATH, 'utf8');
  if (content.includes(`## [${version}] - `)) {
    process.stderr.write(`[changelog] Versão "${version}" já existe em CHANGELOG.md.\n`);
    process.exit(2);
  }

  const unreleasedHeader = '## [Unreleased]';
  const startIdx = content.indexOf(unreleasedHeader);
  if (startIdx === -1) {
    process.stderr.write('[changelog] Seção "## [Unreleased]" não encontrada.\n');
    process.exit(2);
  }

  const afterHeaderIdx = startIdx + unreleasedHeader.length;
  const nextSectionIdx = content.indexOf('\n## [', afterHeaderIdx);
  const unreleasedBody =
    nextSectionIdx === -1
      ? content.slice(afterHeaderIdx).trim()
      : content.slice(afterHeaderIdx, nextSectionIdx).trim();

  if (!unreleasedBody) {
    process.stderr.write('[changelog] Seção "## [Unreleased]" está vazia; nada para promover.\n');
    process.exit(2);
  }

  const before = content.slice(0, startIdx);
  const after = nextSectionIdx === -1 ? '' : content.slice(nextSectionIdx);
  const updated = `${before}## [Unreleased]\n\n## [${version}] - ${releaseDate}\n\n${unreleasedBody}\n${after}`;
  writeFileSync(CHANGELOG_PATH, updated, 'utf8');
  process.stdout.write(`[changelog] Promovido Unreleased -> [${version}] - ${releaseDate}\n`);
}

const args = process.argv.slice(2);
const flag = args[0] ?? '--check';

switch (flag) {
  case '--check':
    validateChangelog();
    break;
  case '--draft':
    draftChangelog();
    break;
  case '--release': {
    const version = args[1];
    const dateFlagIdx = args.indexOf('--date');
    const dateArg = dateFlagIdx !== -1 ? args[dateFlagIdx + 1] : undefined;
    releaseChangelog(version, dateArg);
    break;
  }
  default:
    process.stderr.write(
      `[changelog] Flag desconhecida: "${flag}". Uso: node scripts/changelog.mjs [--check | --draft | --release <version> [--date YYYY-MM-DD]]\n`,
    );
    process.exit(2);
}
