import {
  validateExclusiveEngine,
  type ExclusiveEngineSelection,
} from '../../contracts/sanitizers.js';
import type {
  OutputFilter,
  OutputFilterEngine,
} from '../../ports/output-filter.js';
import { RtkOutputFilter } from './rtk-adapter.js';
import { SnipOutputFilter } from './snip-adapter.js';

export function createOutputFilter(engine: OutputFilterEngine): OutputFilter {
  return engine === 'rtk' ? new RtkOutputFilter() : new SnipOutputFilter();
}

export function resolveExclusiveOutputFilter(
  selection: ExclusiveEngineSelection,
): OutputFilter {
  const engine = validateExclusiveEngine(selection);
  return createOutputFilter(engine);
}
