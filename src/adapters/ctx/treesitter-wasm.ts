import { existsSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type * as WebTreeSitter from 'web-tree-sitter';
import type { ChunkBoundaryType } from '../../domain/structural-chunker.js';

export type CtxLanguage =
  | 'typescript'
  | 'tsx'
  | 'javascript'
  | 'python'
  | 'sql'
  | 'rust'
  | 'markdown'
  | 'json'
  | 'yaml'
  | 'log'
  | 'text';

export type Tier1AstLanguage = 'typescript' | 'tsx' | 'javascript' | 'python' | 'sql' | 'rust';

export type WasmFallbackReason =
  | 'non_ast_language'
  | 'wasm_grammar_missing'
  | 'wasm_parse_timeout'
  | 'wasm_runtime_unavailable';

export interface ExtractedAstSymbol {
  readonly name: string;
  readonly aliases: readonly string[];
  readonly boundaryType: ChunkBoundaryType;
  readonly headingPath: readonly string[];
  readonly charStart: number;
  readonly charEnd: number;
  readonly byteStart: number;
  readonly byteEnd: number;
  readonly lineStart: number;
  readonly lineEnd: number;
  readonly content: string;
}

export type TreesitterExtractOutcome =
  | {
      readonly ok: true;
      readonly language: Tier1AstLanguage;
      readonly symbols: readonly ExtractedAstSymbol[];
    }
  | {
      readonly ok: false;
      readonly language: CtxLanguage;
      readonly reason: WasmFallbackReason;
    };

export interface TreesitterExtractOptions {
  readonly grammarsDir?: string | undefined;
  readonly timeoutMs: number;
  readonly beforeParseHook?: (() => Promise<void>) | undefined;
}

type WebTreeSitterModule = typeof WebTreeSitter;

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const TIER1_GRAMMAR_FILES: Readonly<Record<Tier1AstLanguage, string>> = {
  typescript: 'tree-sitter-typescript.wasm',
  tsx: 'tree-sitter-tsx.wasm',
  javascript: 'tree-sitter-javascript.wasm',
  python: 'tree-sitter-python.wasm',
  sql: 'tree-sitter-sql.wasm',
  rust: 'tree-sitter-rust.wasm',
};

let wasmModulePromise: Promise<WebTreeSitterModule> | undefined;
let wasmLoaded = false;
const languageCache = new Map<string, WebTreeSitter.Language>();

class WasmTimeoutError extends Error {
  constructor() {
    super('WASM parse timeout exceeded');
    this.name = 'WasmTimeoutError';
  }
}

export function isWasmRuntimeLoaded(): boolean {
  return wasmLoaded;
}

export function isWasmLoadedForTest(): boolean {
  return wasmLoaded;
}

export function detectCtxLanguage(relPosixPath: string): CtxLanguage {
  const ext = extname(relPosixPath).toLowerCase();
  switch (ext) {
    case '.ts':
    case '.mts':
    case '.cts':
      return 'typescript';
    case '.tsx':
      return 'tsx';
    case '.js':
    case '.jsx':
    case '.mjs':
    case '.cjs':
      return 'javascript';
    case '.py':
      return 'python';
    case '.sql':
      return 'sql';
    case '.rs':
      return 'rust';
    case '.md':
    case '.markdown':
      return 'markdown';
    case '.json':
      return 'json';
    case '.yaml':
    case '.yml':
      return 'yaml';
    case '.log':
      return 'log';
    default:
      return 'text';
  }
}

export function isTier1AstLanguage(lang: CtxLanguage): lang is Tier1AstLanguage {
  return (
    lang === 'typescript' ||
    lang === 'tsx' ||
    lang === 'javascript' ||
    lang === 'python' ||
    lang === 'sql' ||
    lang === 'rust'
  );
}

export function resolveDefaultGrammarsDir(): string {
  const distSibling = resolve(__dirname, '../../grammars');
  if (existsSync(distSibling)) {
    return distSibling;
  }
  return resolve(__dirname, '../../../dist/grammars');
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  const effectiveMs = Math.max(1, timeoutMs);
  return new Promise<T>((resolvePromise, rejectPromise) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      rejectPromise(new WasmTimeoutError());
    }, effectiveMs);
    timer.unref();

    promise.then(
      (value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolvePromise(value);
      },
      (err: unknown) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        rejectPromise(err);
      },
    );
  });
}

async function loadWebTreeSitter(timeoutMs: number): Promise<WebTreeSitterModule> {
  if (!wasmModulePromise) {
    wasmModulePromise = (async () => {
      const mod = await import('web-tree-sitter');
      await mod.Parser.init();
      wasmLoaded = true;
      return mod;
    })().catch((err: unknown) => {
      wasmModulePromise = undefined;
      throw err;
    });
  }
  return withTimeout(wasmModulePromise, timeoutMs);
}

async function loadGrammar(
  mod: WebTreeSitterModule,
  grammarPath: string,
  timeoutMs: number,
): Promise<WebTreeSitter.Language> {
  const cached = languageCache.get(grammarPath);
  if (cached) return cached;
  const loaded = await withTimeout(mod.Language.load(grammarPath), timeoutMs);
  languageCache.set(grammarPath, loaded);
  return loaded;
}

function buildExtractedSymbol(
  source: string,
  node: WebTreeSitter.Node,
  name: string,
  aliases: readonly string[],
  boundaryType: ChunkBoundaryType,
  headingPath: readonly string[],
): ExtractedAstSymbol {
  const charStart = node.startIndex;
  const charEnd = node.endIndex;
  const content = source.slice(charStart, charEnd);
  const byteStart = Buffer.byteLength(source.slice(0, charStart), 'utf8');
  const byteEnd = byteStart + Buffer.byteLength(content, 'utf8');
  const lineStart = node.startPosition.row + 1;
  const rawEndRow = node.endPosition.row;
  const lineEnd =
    node.endPosition.column === 0 && rawEndRow > node.startPosition.row
      ? rawEndRow
      : rawEndRow + 1;

  return {
    name,
    aliases,
    boundaryType,
    headingPath,
    charStart,
    charEnd,
    byteStart,
    byteEnd,
    lineStart,
    lineEnd: Math.max(lineStart, lineEnd),
    content,
  };
}

function extractTsJsSymbols(source: string, root: WebTreeSitter.Node): ExtractedAstSymbol[] {
  const symbols: ExtractedAstSymbol[] = [];

  const visitDeclaration = (
    declNode: WebTreeSitter.Node,
    spanNode: WebTreeSitter.Node,
  ): void => {
    switch (declNode.type) {
      case 'function_declaration':
      case 'generator_function_declaration': {
        const nameNode = declNode.childForFieldName('name');
        if (nameNode?.text) {
          symbols.push(
            buildExtractedSymbol(source, spanNode, nameNode.text, [], 'function', [nameNode.text]),
          );
        }
        break;
      }
      case 'class_declaration':
      case 'abstract_class_declaration': {
        const nameNode = declNode.childForFieldName('name');
        const className = nameNode?.text;
        if (className) {
          symbols.push(
            buildExtractedSymbol(source, spanNode, className, [], 'class', [className]),
          );
          const body = declNode.childForFieldName('body');
          if (body) {
            for (const member of body.namedChildren) {
              if (
                member.type === 'method_definition' ||
                member.type === 'public_field_definition' ||
                member.type === 'field_definition'
              ) {
                const propName = member.childForFieldName('name')?.text;
                if (propName && propName !== 'constructor') {
                  const qualified = `${className}.${propName}`;
                  symbols.push(
                    buildExtractedSymbol(
                      source,
                      member,
                      qualified,
                      [propName],
                      'function',
                      [className, propName],
                    ),
                  );
                }
              }
            }
          }
        }
        break;
      }
      case 'interface_declaration':
      case 'type_alias_declaration':
      case 'enum_declaration': {
        const nameNode = declNode.childForFieldName('name');
        if (nameNode?.text) {
          symbols.push(
            buildExtractedSymbol(source, spanNode, nameNode.text, [], 'class', [nameNode.text]),
          );
        }
        break;
      }
      case 'lexical_declaration':
      case 'variable_declaration': {
        for (const child of declNode.namedChildren) {
          if (child.type !== 'variable_declarator') continue;
          const idNode = child.childForFieldName('name');
          const valNode = child.childForFieldName('value');
          if (idNode?.type === 'identifier' && idNode.text) {
            const isFn =
              valNode?.type === 'arrow_function' ||
              valNode?.type === 'function_expression' ||
              valNode?.type === 'generator_function';
            symbols.push(
              buildExtractedSymbol(
                source,
                spanNode,
                idNode.text,
                [],
                isFn ? 'function' : 'ast_node',
                [idNode.text],
              ),
            );
          }
        }
        break;
      }
      default:
        break;
    }
  };

  for (const child of root.namedChildren) {
    if (child.type === 'export_statement') {
      const decl = child.childForFieldName('declaration') ?? child.namedChildren[0];
      if (decl) {
        visitDeclaration(decl, child);
      }
    } else {
      visitDeclaration(child, child);
    }
  }

  return symbols;
}

function extractPythonSymbols(source: string, root: WebTreeSitter.Node): ExtractedAstSymbol[] {
  const symbols: ExtractedAstSymbol[] = [];

  const visitItem = (
    node: WebTreeSitter.Node,
    spanNode: WebTreeSitter.Node,
    className?: string,
  ): void => {
    if (node.type === 'decorated_definition') {
      const inner = node.childForFieldName('definition');
      if (inner) {
        visitItem(inner, node, className);
      }
      return;
    }

    if (node.type === 'function_definition') {
      const fnName = node.childForFieldName('name')?.text;
      if (fnName) {
        const fullName = className ? `${className}.${fnName}` : fnName;
        const aliases = className ? [fnName] : [];
        const headingPath = className ? [className, fnName] : [fnName];
        symbols.push(
          buildExtractedSymbol(source, spanNode, fullName, aliases, 'function', headingPath),
        );
      }
      return;
    }

    if (node.type === 'class_definition') {
      const clsName = node.childForFieldName('name')?.text;
      if (clsName) {
        symbols.push(
          buildExtractedSymbol(source, spanNode, clsName, [], 'class', [clsName]),
        );
        const body = node.childForFieldName('body');
        if (body) {
          for (const stmt of body.namedChildren) {
            visitItem(stmt, stmt, clsName);
          }
        }
      }
    }
  };

  for (const child of root.namedChildren) {
    visitItem(child, child);
  }

  return symbols;
}

function normalizeRustTypeName(rawType: string): string {
  const trimmed = rawType.trim();
  const angleIdx = trimmed.indexOf('<');
  const base = angleIdx === -1 ? trimmed : trimmed.slice(0, angleIdx);
  const segs = base.split('::');
  return (segs[segs.length - 1] ?? base).trim();
}

function extractRustSymbols(source: string, root: WebTreeSitter.Node): ExtractedAstSymbol[] {
  const symbols: ExtractedAstSymbol[] = [];

  const visitBlock = (parent: WebTreeSitter.Node, modPrefix?: string): void => {
    for (const child of parent.namedChildren) {
      switch (child.type) {
        case 'function_item': {
          const fnName = child.childForFieldName('name')?.text;
          if (fnName) {
            const fullName = modPrefix ? `${modPrefix}::${fnName}` : fnName;
            const aliases = modPrefix ? [`${modPrefix}.${fnName}`, fnName] : [];
            symbols.push(
              buildExtractedSymbol(
                source,
                child,
                fullName,
                aliases,
                'function',
                modPrefix ? [modPrefix, fnName] : [fnName],
              ),
            );
          }
          break;
        }
        case 'struct_item':
        case 'enum_item':
        case 'trait_item': {
          const name = child.childForFieldName('name')?.text;
          if (name) {
            const fullName = modPrefix ? `${modPrefix}::${name}` : name;
            const aliases = modPrefix ? [`${modPrefix}.${name}`, name] : [];
            symbols.push(
              buildExtractedSymbol(
                source,
                child,
                fullName,
                aliases,
                'class',
                modPrefix ? [modPrefix, name] : [name],
              ),
            );
          }
          break;
        }
        case 'mod_item': {
          const modName = child.childForFieldName('name')?.text;
          if (modName) {
            const fullMod = modPrefix ? `${modPrefix}::${modName}` : modName;
            symbols.push(
              buildExtractedSymbol(source, child, fullMod, modPrefix ? [modName] : [], 'section', [
                fullMod,
              ]),
            );
            const body = child.childForFieldName('body');
            if (body) {
              visitBlock(body, fullMod);
            }
          }
          break;
        }
        case 'impl_item': {
          const typeNode = child.childForFieldName('type');
          const typeName = typeNode?.text ? normalizeRustTypeName(typeNode.text) : undefined;
          const body = child.childForFieldName('body');
          if (typeName) {
            symbols.push(
              buildExtractedSymbol(
                source,
                child,
                `impl ${typeName}`,
                [],
                'class',
                [typeName],
              ),
            );
            if (body) {
              for (const member of body.namedChildren) {
                if (member.type === 'function_item') {
                  const fnName = member.childForFieldName('name')?.text;
                  if (fnName) {
                    const colonQualified = `${typeName}::${fnName}`;
                    const dotQualified = `${typeName}.${fnName}`;
                    symbols.push(
                      buildExtractedSymbol(
                        source,
                        member,
                        colonQualified,
                        [dotQualified, fnName],
                        'function',
                        [typeName, fnName],
                      ),
                    );
                  }
                }
              }
            }
          }
          break;
        }
        default:
          break;
      }
    }
  };

  visitBlock(root);
  return symbols;
}

function cleanSqlIdentifier(raw: string): string {
  return raw.replace(/["`[\]]/g, '').trim();
}

function extractSqlSymbols(source: string, root: WebTreeSitter.Node): ExtractedAstSymbol[] {
  const symbols: ExtractedAstSymbol[] = [];

  const visitStatement = (stmt: WebTreeSitter.Node): void => {
    for (const child of stmt.namedChildren) {
      if (
        child.type === 'create_table' ||
        child.type === 'create_view' ||
        child.type === 'create_materialized_view' ||
        child.type === 'create_function' ||
        child.type === 'create_procedure'
      ) {
        const objRef = child.namedChildren.find((n) => n.type === 'object_reference');
        if (objRef?.text) {
          const qualified = cleanSqlIdentifier(objRef.text);
          const parts = qualified.split('.');
          const shortName = parts[parts.length - 1] ?? qualified;
          const aliases = shortName !== qualified ? [shortName] : [];
          const boundary: ChunkBoundaryType =
            child.type === 'create_function' || child.type === 'create_procedure'
              ? 'function'
              : 'table';
          symbols.push(
            buildExtractedSymbol(source, stmt, qualified, aliases, boundary, [qualified]),
          );
        }
      } else if (child.type === 'cte') {
        const idNode = child.namedChildren.find((n) => n.type === 'identifier');
        if (idNode?.text) {
          const cteName = cleanSqlIdentifier(idNode.text);
          symbols.push(
            buildExtractedSymbol(source, child, cteName, [], 'ast_node', [cteName]),
          );
        }
      }
    }
  };

  for (const child of root.namedChildren) {
    visitStatement(child);
  }

  return symbols;
}

export async function extractSymbolsWithTreesitter(
  relPosixPath: string,
  source: string,
  options: TreesitterExtractOptions,
): Promise<TreesitterExtractOutcome> {
  const language = detectCtxLanguage(relPosixPath);
  if (!isTier1AstLanguage(language)) {
    return { ok: false, language, reason: 'non_ast_language' };
  }

  const grammarsDir = options.grammarsDir ?? resolveDefaultGrammarsDir();
  const grammarFile = TIER1_GRAMMAR_FILES[language];
  const grammarPath = join(grammarsDir, grammarFile);
  if (!existsSync(grammarPath)) {
    return { ok: false, language, reason: 'wasm_grammar_missing' };
  }

  const startMs = performance.now();
  const deadlineMs = startMs + Math.max(1, options.timeoutMs);
  const remaining = (): number => Math.max(1, Math.floor(deadlineMs - performance.now()));

  let mod: WebTreeSitterModule;
  try {
    mod = await loadWebTreeSitter(remaining());
  } catch (err: unknown) {
    if (err instanceof WasmTimeoutError) {
      return { ok: false, language, reason: 'wasm_parse_timeout' };
    }
    return { ok: false, language, reason: 'wasm_runtime_unavailable' };
  }

  if (performance.now() >= deadlineMs) {
    return { ok: false, language, reason: 'wasm_parse_timeout' };
  }

  let langObj: WebTreeSitter.Language;
  try {
    langObj = await loadGrammar(mod, grammarPath, remaining());
  } catch (err: unknown) {
    if (err instanceof WasmTimeoutError) {
      return { ok: false, language, reason: 'wasm_parse_timeout' };
    }
    return { ok: false, language, reason: 'wasm_grammar_missing' };
  }

  if (options.beforeParseHook) {
    try {
      await withTimeout(options.beforeParseHook(), remaining());
    } catch (err: unknown) {
      if (err instanceof WasmTimeoutError) {
        return { ok: false, language, reason: 'wasm_parse_timeout' };
      }
      return { ok: false, language, reason: 'wasm_runtime_unavailable' };
    }
  }

  if (performance.now() >= deadlineMs) {
    return { ok: false, language, reason: 'wasm_parse_timeout' };
  }

  let parser: WebTreeSitter.Parser | null = null;
  let tree: WebTreeSitter.Tree | null = null;

  try {
    parser = new mod.Parser();
    parser.setLanguage(langObj);
    let cancelledByTimeout = false;
    const progressCallback = (): boolean => {
      if (performance.now() >= deadlineMs) {
        cancelledByTimeout = true;
        return true;
      }
      return false;
    };
    tree = parser.parse(source, undefined, {
      // web-tree-sitter@0.27.3 @types declare progressCallback returning void, while runtime cancels on `true`.
      progressCallback: progressCallback as unknown as (state: WebTreeSitter.ParseState) => void,
    });
    if (cancelledByTimeout || tree === null || performance.now() >= deadlineMs) {
      return { ok: false, language, reason: 'wasm_parse_timeout' };
    }

    const rootNode = tree.rootNode;
    let symbols: ExtractedAstSymbol[];
    if (language === 'typescript' || language === 'tsx' || language === 'javascript') {
      symbols = extractTsJsSymbols(source, rootNode);
    } else if (language === 'python') {
      symbols = extractPythonSymbols(source, rootNode);
    } else if (language === 'rust') {
      symbols = extractRustSymbols(source, rootNode);
    } else {
      symbols = extractSqlSymbols(source, rootNode);
    }

    return { ok: true, language, symbols };
  } catch {
    return { ok: false, language, reason: 'wasm_runtime_unavailable' };
  } finally {
    if (tree !== null) {
      tree.delete();
    }
    if (parser !== null) {
      parser.delete();
    }
  }
}

export function findExtractedAstSymbol(
  symbols: readonly ExtractedAstSymbol[],
  requested: string,
): ExtractedAstSymbol | undefined {
  const exact = symbols.find((s) => s.name === requested);
  if (exact) return exact;
  return symbols.find((s) => s.aliases.includes(requested));
}
