# Third-party notices

Aether is released under the [MIT License](LICENSE). It ships, depends on, or was informed by the projects below, which keep their own licenses.

## Shipped with Aether

The build copies six precompiled WebAssembly grammars into `dist/grammars/`. They come from the `tree-sitter-wasm` package, and each one is built from the source of its own project. All of them use the MIT License, reproduced below.

| Files | Project | Copyright |
| :--- | :--- | :--- |
| `tree-sitter-typescript.wasm`, `tree-sitter-tsx.wasm` | [tree-sitter-typescript](https://github.com/tree-sitter/tree-sitter-typescript) | Copyright (c) 2017 Max Brunsfeld |
| `tree-sitter-javascript.wasm` | [tree-sitter-javascript](https://github.com/tree-sitter/tree-sitter-javascript) | Copyright (c) 2014 Max Brunsfeld |
| `tree-sitter-python.wasm` | [tree-sitter-python](https://github.com/tree-sitter/tree-sitter-python) | Copyright (c) 2016 Max Brunsfeld |
| `tree-sitter-rust.wasm` | [tree-sitter-rust](https://github.com/tree-sitter/tree-sitter-rust) | Copyright (c) 2017 Maxim Sokolov |
| `tree-sitter-sql.wasm` | [tree-sitter-sql](https://github.com/DerekStride/tree-sitter-sql) | Copyright (c) 2021 Derek Stride |
| All six, as compiled files | [tree-sitter-wasm](https://github.com/Crysthamus/tree-sitter-wasm) | Copyright (c) 2026 Crysthamus |

```text
Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Runtime dependencies

npm installs these next to Aether, each with its own license file.

| Project | License | Used for |
| :--- | :--- | :--- |
| [ajv](https://github.com/ajv-validator/ajv) | MIT | JSON Schema validation |
| [ajv-formats](https://github.com/ajv-validator/ajv-formats) | MIT | `date-time` and `uri` formats |
| [web-tree-sitter](https://github.com/tree-sitter/tree-sitter) | MIT | Parsing code for `ctx read` |
| [yaml](https://github.com/eemeli/yaml) | ISC | Reading `manifest.yaml` |

## Development tools

These are used to build, test and document Aether. They are not part of the package.

| Project | License | Used for |
| :--- | :--- | :--- |
| [TypeScript](https://github.com/microsoft/TypeScript) | Apache-2.0 | Compiler |
| [Vitest](https://github.com/vitest-dev/vitest) | MIT | Tests |
| [fast-check](https://github.com/dubzzz/fast-check) | MIT | Property-based tests |
| [@types/node](https://github.com/DefinitelyTyped/DefinitelyTyped) | MIT | Node.js types |
| [js-tiktoken](https://github.com/dqbd/tiktoken) | MIT | Reference counts for calibrating the token counter |
| [gpt-tokenizer](https://github.com/niieani/gpt-tokenizer) | MIT | Reference counts for calibrating the token counter |
| [MkDocs](https://github.com/mkdocs/mkdocs) | BSD-2-Clause | Documentation site |
| [Material for MkDocs](https://github.com/squidfunk/mkdocs-material) | MIT | Documentation theme |
| [pre-commit](https://github.com/pre-commit/pre-commit) and [pre-commit-hooks](https://github.com/pre-commit/pre-commit-hooks) | MIT | Git hooks |
| [conventional-pre-commit](https://github.com/compilerla/conventional-pre-commit) | Apache-2.0 | Commit message check |

## Ideas and references

These projects and papers informed the design. No code was copied from them. The full assessment, in Portuguese, is in [`design/SCIENTIFIC_REFERENCES_ASSESSMENT.md`](https://github.com/Tiao553/aether/blob/master/design/SCIENTIFIC_REFERENCES_ASSESSMENT.md).

| Reference | License | What it informed |
| :--- | :--- | :--- |
| [RTK (Rust Token Killer)](https://github.com/rtk-ai/rtk) | Apache-2.0 | The idea behind the `rtk` output filter. Aether's filter is its own TypeScript implementation and does not call the RTK binary. |
| [ACON](https://github.com/microsoft/acon), [arXiv:2510.00615](https://arxiv.org/abs/2510.00615) | MIT | Study of context compression. Not implemented. |
| [opencode-dynamic-context-pruning](https://github.com/Tarquinen/opencode-dynamic-context-pruning) | AGPL-3.0 | Study of history pruning strategies |
| [RFC 5681, TCP Congestion Control](https://www.rfc-editor.org/rfc/rfc5681) | IETF specification | The controller that grows and cuts the L3 budget |
| MemGPT, [arXiv:2310.08560](https://arxiv.org/abs/2310.08560) | Paper | Separating active context from storage |
| Context-Folding, [arXiv:2510.11967](https://arxiv.org/abs/2510.11967) | Paper | Folding old output into restorable references |
| Lost in the Middle, [arXiv:2307.03172](https://arxiv.org/abs/2307.03172) | Paper | Keeping required context at the start of the window |
