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

/** Parallel limits tuned for 512 MB default memory. */
export const KEYWORD_CONCURRENCY = 3;
export const SELLER_CONCURRENCY = 3;
export const DETAIL_CONCURRENCY = 5;
export const ENRICH_CONCURRENCY = 4;
export const URL_CONCURRENCY = 3;

/** Randomized jitter (ms) between chunks to stay polite. */
export function jitterBetween(minMs = 120, maxMs = 480): Promise<void> {
    const ms = Math.floor(minMs + Math.random() * Math.max(1, maxMs - minMs));
    return new Promise((resolve) => setTimeout(resolve, ms));
}
