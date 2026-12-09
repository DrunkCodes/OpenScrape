/**
 * budget.ts — wall-clock + HTTP request budgets per lead.
 *
 * The engine must never run away: every fetch is gated on remaining budget.
 * Depth presets (fast/standard/deep) come from the spec; explicit options.maxMs
 * and options.maxHttpRequests override them (applied in normalize.ts).
 */
import { Depth } from './types.js';

export interface BudgetLimits {
  maxMs: number;
  maxHttpRequests: number;
  maxDomainsToVerify: number;
  crawlPages: number;
}

/**
 * Tuned for batch lead jobs with residential proxies:
 *  - `fast` ~5–12s p50 when domain_guess/hint hits (verify top domain first)
 *  - `standard` ~12–25s when SERP needed
 * Cold proxy hops to real company sites often take 4–8s — website timeout must
 * cover that, and wall-clock must allow at least one successful homepage fetch
 * plus one SERP retry round (fresh session) before verify starts.
 */
export const DEPTH_BUDGETS: Record<Depth, BudgetLimits> = {
  fast: { maxMs: 15_000, maxHttpRequests: 10, maxDomainsToVerify: 2, crawlPages: 1 },
  standard: { maxMs: 28_000, maxHttpRequests: 16, maxDomainsToVerify: 3, crawlPages: 2 },
  deep: { maxMs: 45_000, maxHttpRequests: 40, maxDomainsToVerify: 6, crawlPages: 4 },
};

/** Per-request caps. Website needs headroom for slow residential exits. */
export const TIMEOUTS = {
  search: 7_000,
  website: 12_000,
  crawl: 8_000,
  sourcePage: 8_000,
} as const;

export type FetchKind = keyof typeof TIMEOUTS;

export class BudgetTracker {
  private start: number;
  private used = 0;

  constructor(
    private readonly limits: BudgetLimits,
    log?: (msg: string, data?: Record<string, unknown>) => void,
  ) {
    void log;
    this.start = Date.now();
  }

  get elapsedMs(): number {
    return Date.now() - this.start;
  }

  get timeLeft(): number {
    return Math.max(0, this.limits.maxMs - this.elapsedMs);
  }

  get requestsUsed(): number {
    return this.used;
  }

  get requestsLeft(): number {
    return Math.max(0, this.limits.maxHttpRequests - this.used);
  }

  /** Can we afford a fetch of `kind`? Checks both remaining time and request quota. */
  canFetch(_kind: FetchKind): boolean {
    if (this.requestsLeft <= 0) return false;
    // Allow short last-hop fetches (homepage verify / contact page) — the previous
    // 3s floor starved `fast` after a single slow Clearbit/SERP call.
    return this.timeLeft > 800;
  }

  /** The timeout to use for a fetch of `kind`, capped by the remaining budget. */
  deadlineFor(kind: FetchKind): number {
    const timeout = TIMEOUTS[kind];
    // Never schedule a request longer than remaining budget (minus a small margin).
    return Math.max(800, Math.min(timeout, Math.max(800, this.timeLeft - 100)));
  }

  /** Reserve one HTTP request slot. Call before issuing a fetch. */
  reserve(): boolean {
    if (this.requestsLeft <= 0) return false;
    this.used += 1;
    return true;
  }

  /** True when the wall-clock budget is exhausted. */
  get exhausted(): boolean {
    return this.timeLeft <= 0 || this.requestsLeft <= 0;
  }

  /** Human-readable budget state for logs. */
  snapshot(): Record<string, number> {
    return { elapsedMs: this.elapsedMs, maxMs: this.limits.maxMs, requests: this.used, maxRequests: this.limits.maxHttpRequests };
  }
}

/** Small concurrency limiter (mapLimit) shared by pipeline fan-out. */
export async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const workers = new Array<Promise<void>>(Math.min(limit, items.length));
  for (let i = 0; i < workers.length; i++) {
    workers[i] = (async () => {
      while (true) {
        const idx = next++;
        if (idx >= items.length) return;
        try {
          results[idx] = await fn(items[idx] as T, idx);
        } catch (err) {
          // Callers are responsible for catching; propagate as-is.
          throw err;
        }
      }
    })();
  }
  await Promise.all(workers);
  return results;
}
