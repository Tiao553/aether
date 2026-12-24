import type { EventCapability, HostAdapter } from '../../../ports/host-bridge.js';
import { installer } from './installer.js';
import { translator } from './translator.js';

const capabilities: readonly EventCapability[] = [
  {
    event: 'session.start',
    nativeEvents: ['sessionStart'],
    capability: 'INJ',
    blocks: false,
    proof: 'model',
    note: 'new and resume; runs after userPromptSubmitted in -p and not again after compaction',
  },
  {
    event: 'pre.prompt',
    nativeEvents: ['userPromptSubmitted'],
    capability: 'INJ',
    blocks: false,
    proof: 'model',
    note: 'also delivers the reinjection after a compaction',
  },
  {
    event: 'pre.tool',
    nativeEvents: ['preToolUse'],
    capability: 'OBS',
    blocks: true,
    proof: 'model',
    note: 'deny by JSON only, and only with --enforce; a hook that exits non-zero would also deny',
  },
  {
    event: 'post.tool',
    nativeEvents: ['postToolUse'],
    capability: 'TRF',
    blocks: false,
    proof: 'model',
    note: 'replaces successful powershell results the host still hands whole (up to 20 KiB); saved outputs and other tools get a pointer',
  },
  {
    event: 'compaction',
    nativeEvents: ['preCompact'],
    capability: 'OBS',
    blocks: false,
    proof: 'host-stub',
    note: 'proven on the real host with a local stub provider, never with a model',
  },
  {
    event: 'pre.model',
    nativeEvents: [],
    capability: 'N/D',
    blocks: false,
    proof: 'none',
    note: 'Copilot CLI has no per-request event',
  },
];

export const hostAdapter: HostAdapter = {
  id: 'copilot',
  translator,
  installer,
  capabilities,
  experimental: null,
};
