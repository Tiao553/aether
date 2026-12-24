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
    note: 'new conversations only; a resumed one is covered by pre.prompt',
  },
  {
    event: 'pre.prompt',
    nativeEvents: ['PreInvocation'],
    capability: 'INJ',
    blocks: false,
    proof: 'model',
    note: 'PreInvocation with invocationNum 0',
  },
  {
    event: 'pre.tool',
    nativeEvents: ['PreToolUse'],
    capability: 'OBS',
    blocks: true,
    proof: 'model',
    note: 'installed only with --enforce; deny by JSON, otherwise {} (permission checks kept: proven in strict mode); hook failures fail open',
  },
  {
    event: 'post.tool',
    nativeEvents: ['PostToolUse'],
    capability: 'TRF',
    blocks: false,
    proof: 'model',
    note: 'replacement for synchronous run_command only; output.txt keeps the original (not redaction)',
  },
  {
    event: 'compaction',
    nativeEvents: [],
    capability: 'N/D',
    blocks: false,
    proof: 'none',
    note: 'no event and no checkpoint; a CHECKPOINT step in the transcript triggers reinjection at the next prompt (not proven)',
  },
  {
    event: 'pre.model',
    nativeEvents: ['PreInvocation'],
    capability: 'OBS',
    blocks: false,
    proof: 'model',
    note: 'invocationNum above 0; observe only: pending notes and reinjection wait for the next prompt',
  },
];

export const hostAdapter: HostAdapter = {
  id: 'antigravity',
  translator,
  installer,
  capabilities,
  experimental: null,
};
