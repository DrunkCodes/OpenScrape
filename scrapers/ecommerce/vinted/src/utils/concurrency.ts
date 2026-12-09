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

/**
 * Parallel limits tuned from live Vinted runs: keyword searches fan out
 * moderately, per-item enrichment runs wider since it is IO-bound, and
 * seller work stays conservative so a single market surface is never
 * hammered.
 */
export const KEYWORD_CONCURRENCY = 3;
export const SELLER_CONCURRENCY = 3;
export const DETAIL_CONCURRENCY = 8;
export const URL_CONCURRENCY = 3;

/** Small randomized pause between keyword chunks. */
export async function jitterPause(minMs = 250, maxMs = 650): Promise<void> {
    const ms = minMs + Math.floor(Math.random() * (maxMs - minMs));
    await new Promise((resolve) => setTimeout(resolve, ms));
}
