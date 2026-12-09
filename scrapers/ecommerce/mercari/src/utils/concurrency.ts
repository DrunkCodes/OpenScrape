/** Parallel keyword / item concurrency cap. */
export const KEYWORD_CONCURRENCY = 4;

/** Concurrency cap for detail-enrichment work. */
export const ENRICH_CONCURRENCY = 6;

/**
 * Map an array through an async iterator with bounded concurrency.
 * Returns results in the same order as the input array.
 */
export async function mapWithConcurrency<T, R>(
    items: T[],
    concurrency: number,
    fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
    const results: R[] = new Array(items.length);
    let nextIndex = 0;

    async function worker(): Promise<void> {
        while (nextIndex < items.length) {
            const idx = nextIndex++;
            results[idx] = await fn(items[idx], idx);
        }
    }

    const workers = Array.from({ length: Math.min(concurrency, items.length) }, () => worker());
    await Promise.all(workers);
    return results;
}

/** Small randomized pause between keyword chunks to stay polite and reliable. */
export async function jitterDelay(baseMs = 250): Promise<void> {
    const delay = baseMs + Math.floor(Math.random() * baseMs);
    await new Promise((resolve) => setTimeout(resolve, delay));
}
