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
 * Process items in batches of `batchSize`, checking `shouldStop` between batches
 * so the caller can early-exit once enough data was collected.
 * Returns only the successfully produced values.
 */
export async function processBatches<T, R>(
    items: readonly T[],
    batchSize: number,
    fn: (item: T, index: number) => Promise<R | null>,
    shouldStop?: (producedSoFar: number) => boolean,
): Promise<R[]> {
    const produced: R[] = [];
    for (let start = 0; start < items.length; start += batchSize) {
        if (shouldStop?.(produced.length)) break;
        const batch = items.slice(start, start + batchSize);
        const settled = await Promise.all(
            batch.map((item, offset) => fn(item, start + offset).catch(() => null)),
        );
        for (const result of settled) {
            if (result !== null) produced.push(result);
        }
    }
    return produced;
}
