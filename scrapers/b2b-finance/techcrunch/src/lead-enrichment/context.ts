/**
 * context.ts — the shared plumbing passed to every strategy so strategies stay
 * swappable and never reach for globals.
 */
import type { HttpClient } from './client.js';
import type { BudgetTracker } from './budget.js';
import type { NormalizedSeed } from './types.js';

export interface Logger {
  info(msg: string, data?: Record<string, unknown>): void;
  warn(msg: string, data?: Record<string, unknown>): void;
  error(msg: string, data?: Record<string, unknown>): void;
}

export interface StrategyContext {
  client: HttpClient;
  budget: BudgetTracker;
  seed: NormalizedSeed;
  log: Logger;
}

/** Structured JSON logger writing to stderr (library mode stays quiet on stdout). */
export function createLogger(quiet = false): Logger {
  const emit = (level: 'info' | 'warn' | 'error', msg: string, data?: Record<string, unknown>) => {
    if (quiet) return;
    const line = JSON.stringify({ t: new Date().toISOString(), level, msg, ...(data ?? {}) });
    process.stderr.write(`${line}\n`);
  };
  return {
    info: (m, d) => emit('info', m, d),
    warn: (m, d) => emit('warn', m, d),
    error: (m, d) => emit('error', m, d),
  };
}
