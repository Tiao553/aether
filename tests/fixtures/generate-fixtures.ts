import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const currentDir = dirname(fileURLToPath(import.meta.url));
const outputsDir = resolve(currentDir, 'outputs');

function estimateTokens(text: string): number {
  const byChars = Math.ceil(text.length / 4);
  const byWords = text.trim().split(/\s+/).length;
  return Math.max(byChars, byWords);
}

function buildPytestLog(): string {
  const lines: string[] = [
    '# fixture: pytest-fail.log',
    'cwd: C:/workspace/sample-project',
    'command: pytest -vv tests/',
    'exit_code: 1',
    '=== test session starts ===',
    'platform win32 -- Python 3.12.7, pytest-8.3.3',
    'collected 480 items',
    '',
  ];

  for (let i = 1; i <= 478; i++) {
    const idx = String(i).padStart(3, '0');
    lines.push(
      `tests/unit/test_context_window_${idx}.py::test_layer_admission_preserves_l0_invariants_${idx} PASSED [ ${((i / 480) * 100).toFixed(1)}%] ` +
        `duration=0.012s revision=sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef tokens_checked=1840 lacuna_ratio=0.300 scope=ws-01/proj-a`,
    );
  }

  lines.push(
    'tests/unit/test_auth_guard.py::test_revoked_authorization_blocks_restore FAILED [ 99.8%]',
    'tests/unit/test_cas_writer.py::test_stale_revision_raises_conflict PASSED [100.0%]',
    '',
    '================================== FAILURES ===================================',
    '__________________ test_revoked_authorization_blocks_restore __________________',
    'Traceback (most recent call last):',
    '  File "src/auth/guard.py", line 88, in verify_authorization',
    '    raise PermissionError("TaskAuthorization/v3 revoked for warm cache restore")',
    'PermissionError: TaskAuthorization/v3 revoked for warm cache restore',
    '========================= 1 failed, 479 passed in 5.82s =======================',
    'exit_code: 1',
  );

  // Garante >= 25.000 tokens tanto por chars/4 quanto por contagem de palavras.
  let extraIdx = 1;
  let body = lines.join('\n');
  while (estimateTokens(body) < 28000 || body.length < 112000) {
    lines.splice(
      lines.length - 10,
      0,
      `INFO [pytest.capture] test_case=${String(extraIdx).padStart(4, '0')} module=src/domain/window.ts assertion=headroom_preserved expected_revision=${extraIdx} active_tokens=24310 lacuna_free=160690 cache_prefix_intact=true`,
    );
    extraIdx++;
    body = lines.join('\n');
  }
  return `${body}\n`;
}

function buildTscLog(): string {
  const lines: string[] = [
    '# fixture: tsc-fail.log',
    'cwd: C:/workspace/sample-project',
    'command: npx tsc --noEmit --pretty false',
    'exit_code: 2',
    '',
  ];

  for (let i = 1; i <= 750; i++) {
    const idx = String(i).padStart(3, '0');
    lines.push(
      `src/domain/admission/rule_${idx}.ts(${(i % 90) + 1},14): error TS2322: Type 'string | undefined' is not assignable to type 'string'. ExactOptionalPropertyTypes requires explicit handling before committing projection revision ${idx}.`,
    );
  }

  lines.push(
    '',
    'Found 750 errors in 750 files.',
    'exit_code: 2',
  );
  return `${lines.join('\n')}\n`;
}

function buildGitDiffLog(): string {
  const lines: string[] = [
    '# fixture: git-diff.log',
    'cwd: C:/workspace/sample-project',
    'command: git diff --unified=3 origin/main...HEAD',
    'exit_code: 0',
    '',
  ];

  for (let i = 1; i <= 260; i++) {
    const idx = String(i).padStart(3, '0');
    lines.push(
      `diff --git a/src/modules/module_${idx}.ts b/src/modules/module_${idx}.ts`,
      `index 1111111..2222222 100644`,
      `--- a/src/modules/module_${idx}.ts`,
      `+++ b/src/modules/module_${idx}.ts`,
      `@@ -10,6 +10,9 @@ export function computeWindowBudget_${idx}(availableTokens: number): number {`,
      `   const lacunaRatio = 0.30;`,
      `-  return availableTokens;`,
      `+  const reservedLacuna = Math.floor(availableTokens * lacunaRatio);`,
      `+  // Maintain deterministic TCP/AIMD headroom across revision ${idx}.`,
      `+  return Math.max(0, availableTokens - reservedLacuna);`,
      ` }`,
    );
  }

  lines.push('exit_code: 0');
  return `${lines.join('\n')}\n`;
}

mkdirSync(outputsDir, { recursive: true });
const targets: readonly [string, string][] = [
  ['pytest-fail.log', buildPytestLog()],
  ['tsc-fail.log', buildTscLog()],
  ['git-diff.log', buildGitDiffLog()],
];

const summary: Record<string, { bytes: number; est_tokens_chars: number; words: number }> = {};
for (const [name, content] of targets) {
  writeFileSync(join(outputsDir, name), content, 'utf8');
  summary[name] = {
    bytes: Buffer.byteLength(content, 'utf8'),
    est_tokens_chars: Math.ceil(content.length / 4),
    words: content.trim().split(/\s+/).length,
  };
}

console.log(JSON.stringify(summary));
