import type { EventCapability, HostAdapter } from '../../../ports/host-bridge.js';
import { installer } from './installer.js';
import { translator } from './translator.js';

const capabilities: readonly EventCapability[] = [
  {
    event: 'session.start',
    nativeEvents: ['SessionStart'],
    capability: 'INJ',
    blocks: false,
    proof: 'model',
    note: 'startup and compact; `resume`, `clear` and `fork` are not proven',
  },
  {
    event: 'pre.prompt',
    nativeEvents: ['UserPromptSubmit'],
    capability: 'INJ',
    blocks: false,
    proof: 'model',
    note: null,
  },
  {
    event: 'pre.tool',
    nativeEvents: ['PreToolUse'],
    capability: 'OBS',
    blocks: true,
    proof: 'model',
    note: 'deny by JSON only, and only with --enforce',
  },
  {
    event: 'post.tool',
    nativeEvents: ['PostToolUse'],
    capability: 'INJ',
    blocks: false,
    proof: 'model',
    note:
      'pointer only, the output is not replaced; Codex truncates long output (about 10k tokens) before ' +
      'the hook, so only what the hook received is stored (original_complete=false)',
  },
  {
    event: 'compaction',
    nativeEvents: ['PreCompact'],
    capability: 'OBS',
    blocks: false,
    proof: 'model',
    note: 'automatic compaction only is proven; manual /compact is not',
  },
  {
    event: 'pre.model',
    nativeEvents: ['PreModelRequest'],
    capability: 'OBS',
    blocks: false,
    proof: 'model',
    note: 'observe only',
  },
];

export const hostAdapter: HostAdapter = {
  id: 'codex',
  translator,
  installer,
  capabilities,
  experimental: null,
};
