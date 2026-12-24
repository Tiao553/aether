#!/usr/bin/env node
import { copyFileSync, existsSync, mkdirSync, rmSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const REPO_ROOT = resolve(__dirname, '..');

const TIER1_GRAMMARS = [
  'typescript',
  'tsx',
  'javascript',
  'python',
  'rust',
  'sql',
];

const SRC_PKG_ROOT = join(REPO_ROOT, 'node_modules', 'tree-sitter-wasm');
const SRC_OUT_DIR = join(SRC_PKG_ROOT, 'out');
const SRC_LICENSE = join(SRC_PKG_ROOT, 'LICENSE');
const DEST_DIR = join(REPO_ROOT, 'dist', 'grammars');

export function copyWasmGrammars() {
  if (!existsSync(SRC_OUT_DIR)) {
    throw new Error(
      `Pacote devDependencies tree-sitter-wasm não encontrado em ${SRC_OUT_DIR}. Execute npm install antes do build.`,
    );
  }
  if (!existsSync(SRC_LICENSE)) {
    throw new Error(`Arquivo LICENSE de tree-sitter-wasm ausente em ${SRC_LICENSE}.`);
  }

  rmSync(DEST_DIR, { recursive: true, force: true });
  mkdirSync(DEST_DIR, { recursive: true });

  const copied = [];
  for (const lang of TIER1_GRAMMARS) {
    const fileName = `tree-sitter-${lang}.wasm`;
    const srcPath = join(SRC_OUT_DIR, lang, fileName);
    if (!existsSync(srcPath)) {
      throw new Error(`Gramática WASM obrigatória ausente: ${srcPath}`);
    }
    const stat = statSync(srcPath);
    if (!stat.isFile() || stat.size === 0) {
      throw new Error(`Gramática WASM inválida ou vazia: ${srcPath}`);
    }
    const destPath = join(DEST_DIR, fileName);
    copyFileSync(srcPath, destPath);
    copied.push({ fileName, bytes: stat.size });
  }

  copyFileSync(SRC_LICENSE, join(DEST_DIR, 'LICENSE.tree-sitter-wasm'));
  return { destDir: DEST_DIR, copied };
}

const invokedDirectly =
  process.argv[1] !== undefined && resolve(process.argv[1]) === __filename;

if (invokedDirectly) {
  const result = copyWasmGrammars();
  const totalBytes = result.copied.reduce((acc, item) => acc + item.bytes, 0);
  process.stdout.write(
    `Copied ${result.copied.length} ABI-15 WASM grammars + LICENSE.tree-sitter-wasm to ${result.destDir} (${totalBytes} bytes).\n`,
  );
}
