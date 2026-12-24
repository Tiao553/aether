import { availableParallelism } from 'node:os';
import { defineConfig } from 'vitest/config';

// Many tests spawn Git and the built CLI. At one worker per core they starve each other: AT-309 went
// past its 5 s timeout on a 16-thread machine, and stayed under 2 s with 4 workers, no slower overall.
// Smaller machines keep the Vitest default (cores - 1).
const MAX_WORKERS = Math.max(1, Math.min(4, availableParallelism() - 1));

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    minWorkers: 1,
    maxWorkers: MAX_WORKERS,
  },
});
