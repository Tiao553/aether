import { availableParallelism } from 'node:os';
import { defineConfig } from 'vitest/config';

// Many tests spawn Git and the built CLI. At one worker per core they starve each other: AT-309 went
// past its 5 s timeout on a 16-thread machine, and stayed under 2 s with 4 workers, no slower overall.
// Smaller machines keep that ratio, one worker for 4 cores: with 3 workers on the 4 cores of a GitHub
// runner, tests with a time limit failed at random.
const MAX_WORKERS = Math.max(1, Math.min(4, Math.floor(availableParallelism() / 4)));

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
    minWorkers: 1,
    maxWorkers: MAX_WORKERS,
  },
});
