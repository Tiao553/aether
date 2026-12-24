/** Loads one host adapter on demand, so `hook run` pays only for the host in use. */
import type { HostAdapter, HostAdapterModule, HostId } from '../../ports/host-bridge.js';

/** Lets `host detect` list every host even when an adapter folder is missing. */
export const HOST_BINARY_NAMES: Readonly<Record<HostId, readonly string[]>> = {
  claude: ['claude'],
  codex: ['codex'],
  copilot: ['copilot'],
  antigravity: ['agy'],
};

/** `id` must be one of HOST_IDS (validated by the caller). */
export async function loadHostAdapter(id: HostId): Promise<HostAdapter> {
  const url = new URL(`./${id}/index.js`, import.meta.url);
  const mod = (await import(url.href)) as HostAdapterModule;
  return mod.hostAdapter;
}
