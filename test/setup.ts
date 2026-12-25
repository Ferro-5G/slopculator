import { afterEach, vi } from 'vitest';
import { setExactBudget } from '../src/engine/precise';

/**
 * Exact evaluation gives up after 40 ms of wall-clock time and keeps the double. Vitest runs files concurrently, so on
 * a busy machine a line can spend that long waiting for a core, and a test that expects the exact answer then fails at
 * random. The suite checks what the engine computes, not how fast this machine is, so it gets a budget no run reaches.
 */
export const TEST_EXACT_BUDGET_MS = 10_000;

setExactBudget(TEST_EXACT_BUDGET_MS);

// Keep spies and budget overrides from leaking across files when workers are reused (isolate: false).
afterEach(() => {
  vi.restoreAllMocks();
  setExactBudget(TEST_EXACT_BUDGET_MS);
});
