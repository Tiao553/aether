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
    note: 'startup, resume and compact; `clear` and `fork` are not proven',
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
    note: 'deny by JSON only, and only with --enforce; bypassPermissions is not proven',
  },
  {
    event: 'post.tool',
    nativeEvents: ['PostToolUse'],
    capability: 'TRF',
    blocks: false,
    proof: 'model',
    note: 'output replacement for Bash and Read only; failed commands raise PostToolUseFailure (not installed)',
  },
  {
    event: 'compaction',
    nativeEvents: ['PreCompact'],
    capability: 'OBS',
    blocks: false,
    proof: 'model',
    note: 'manual /compact only; automatic compaction is not proven',
  },
  {
    event: 'pre.model',
    nativeEvents: [],
    capability: 'N/D',
    blocks: false,
    proof: 'none',
    note: 'Claude Code has no per-request event',
  },
];

export const hostAdapter: HostAdapter = {
  id: 'claude',
  translator,
  installer,
  capabilities,
  experimental: null,
};
