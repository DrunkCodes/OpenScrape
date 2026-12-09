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
 * Parallel limits. A single warmed catalog session is reused for the whole
 * run, so work stays sequential — this keeps memory flat and avoids
 * tripping the site's rate limits mid-run.
 */
export const KEYWORD_CONCURRENCY = 1;
export const SELLER_CONCURRENCY = 1;
export const DETAIL_CONCURRENCY = 1;
export const URL_CONCURRENCY = 1;

/**
 * How many search results are enriched as one group. Grouping lets a small set
 * of items fetch their details together while a row is still written as soon
 * as its own details arrive.
 */
export const ENRICH_GROUP_SIZE = 5;

/** Small randomized pause between keyword chunks. */
export async function jitterPause(minMs = 400, maxMs = 900): Promise<void> {
    const ms = minMs + Math.floor(Math.random() * (maxMs - minMs));
    await new Promise((resolve) => setTimeout(resolve, ms));
}
