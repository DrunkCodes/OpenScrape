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
 * Parallel limits for the browser-render tier: ONE shared page pool serves
 * keyword searches, seller inventories, and detail enrichment.
 *
 * These limits must together fit inside the pool (see VestiaireClient's
 * poolSize). When they do not, a catalog page can be left half-rendered while
 * other workers hog the pool — and a half-rendered catalog grid is
 * indistinguishable from a genuinely empty search, which is how a keyword
 * silently came back with zero results.
 *
 * Keyword searches therefore run ONE AT A TIME (catalog grids are the fragile
 * surface), while detail pages — each independent and cheap to lose — fan out.
 * This mirrors the sibling resale actors. Budget: 1 keyword + 4 details = 5 of
 * the pool's 6 pages, leaving a spare.
 */
export const KEYWORD_CONCURRENCY = 1;
export const SELLER_CONCURRENCY = 3;
export const DETAIL_CONCURRENCY = 4;
export const URL_CONCURRENCY = 3;

/** Small randomized pause between keyword/seller chunks. */
export async function jitterPause(minMs = 250, maxMs = 600): Promise<void> {
    const ms = minMs + Math.floor(Math.random() * (maxMs - minMs));
    await new Promise((resolve) => setTimeout(resolve, ms));
}
