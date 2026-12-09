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
 * Parallel limits, tuned against live runs on this marketplace: keyword
 * searches tolerate light parallelism while enrichment fans out moderately.
 * Detail fan-out assumes a stable, pooled connection layer (cached
 * dispatchers + sticky sessions) — per-request handshakes would make 8
 * parallel detail tasks slow and flaky.
 */
export const KEYWORD_CONCURRENCY = 2;
export const SELLER_CONCURRENCY = 3;
export const DETAIL_CONCURRENCY = 8;
export const URL_CONCURRENCY = 3;

/** Small randomized pause between keyword chunks. */
export async function jitterPause(minMs = 250, maxMs = 600): Promise<void> {
    const ms = minMs + Math.floor(Math.random() * (maxMs - minMs));
    await new Promise((resolve) => setTimeout(resolve, ms));
}
