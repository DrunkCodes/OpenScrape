/**
 * Run async work over items with a fixed concurrency limit
 * (same pattern as Google Maps / Depop actors).
 */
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

/** Parallel limits tuned for ~1024 MB default memory. */
export const KEYWORD_CONCURRENCY = 5;
export const DETAIL_CONCURRENCY = 6;
export const ENRICH_CONCURRENCY = 6;
export const URL_CONCURRENCY = 3;
/** Comment targets (session work is serialized; HTTP fallback still benefits). */
export const COMMENT_CONCURRENCY = 3;
/** Hashtag list items when mixing meta + optional videos. */
export const HASHTAG_CONCURRENCY = 2;
/** Related seed videos / creator grids that share one browser session. */
export const SESSION_TASK_CONCURRENCY = 2;
