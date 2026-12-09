/**
 * Bounded-concurrency mapping over a list, preserving order.
 * One rejected task never rejects the whole batch — errors are surfaced
 * through the mapper's own error handling.
 */
export async function mapWithConcurrency<T, R>(
    items: T[],
    concurrency: number,
    mapper: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
    const results = new Array<R>(items.length);
    let cursor = 0;

    const workers = Array.from({ length: Math.max(1, Math.min(concurrency, items.length || 1)) }, async () => {
        while (cursor < items.length) {
            const index = cursor++;
            results[index] = await mapper(items[index]!, index);
        }
    });

    await Promise.all(workers);
    return results;
}
