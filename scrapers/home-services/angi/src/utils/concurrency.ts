/** Run async work over items with a fixed concurrency limit. */
export async function mapWithConcurrency<T, R>(
    items: readonly T[],
    limit: number,
    fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
    if (!items.length) return [];

    const results = new Array<R>(items.length);
    let nextIndex = 0;
    const workerCount = Math.max(1, Math.min(limit, items.length));

    async function worker(): Promise<void> {
        while (true) {
            const index = nextIndex;
            nextIndex += 1;
            if (index >= items.length) return;
            results[index] = await fn(items[index], index);
        }
    }

    await Promise.all(Array.from({ length: workerCount }, () => worker()));

    return results;
}

export function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * A shared gate for long-lived pipelines: at most `limit` callbacks run at
 * once, and queued callbacks start the moment a slot frees up. Unlike
 * mapWithConcurrency (which processes a fixed array), the limiter accepts work
 * as it arrives, so a producer can keep feeding rows while earlier ones are
 * still being enriched.
 */
export function makeLimiter(limit: number): <T>(fn: () => Promise<T>) => Promise<T> {
    const max = Math.max(1, limit);
    let active = 0;
    const waiters: Array<() => void> = [];

    return async <T>(fn: () => Promise<T>): Promise<T> => {
        if (active >= max) await new Promise<void>((resolve) => waiters.push(resolve));
        active += 1;
        try {
            return await fn();
        } finally {
            active -= 1;
            waiters.shift()?.();
        }
    };
}

/**
 * Search tasks run one at a time (a single warm session keeps result pages
 * consistent), while per-business enrichment fans out moderately.
 */
export const TASK_CONCURRENCY = 1;
export const DETAIL_CONCURRENCY = 4;

/** Small randomized pause between batches. */
export async function jitterPause(minMs = 250, maxMs = 700): Promise<void> {
    const ms = minMs + Math.floor(Math.random() * Math.max(1, maxMs - minMs));
    await sleep(ms);
}
