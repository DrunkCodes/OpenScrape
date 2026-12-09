/**
 * Run async work over a list with a fixed concurrency limit.
 * Workers pull from a shared index so slow items don't stall the batch,
 * and results are returned in input order.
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
            results[index] = await fn(items[index]!, index);
        }
    }

    await Promise.all(Array.from({ length: workerCount }, () => worker()));
    return results;
}

/**
 * Concurrency limits tuned for the 1024 MB default memory.
 * Each unit does a lightweight fetch + parse, so several run comfortably in parallel.
 */
export const DETAIL_CONCURRENCY = 4;
export const REVIEW_CONCURRENCY = 3;
export const PHOTO_CONCURRENCY = 3;
export const CATEGORY_CONCURRENCY = 3;
export const URL_CONCURRENCY = 4;
export const QUERY_CONCURRENCY = 3;
export const ENRICH_CONCURRENCY = 4;
export const PIPELINE_CONCURRENCY = 4;
