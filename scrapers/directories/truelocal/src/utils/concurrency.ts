/** Run `fn` over `items` with at most `limit` in flight. Order is preserved. */
export async function mapWithConcurrency<T, R>(
    items: T[],
    limit: number,
    fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
    const workers = Math.max(1, Math.min(limit, items.length || 1));
    const results = new Array<R>(items.length);
    let cursor = 0;
    await Promise.all(
        Array.from({ length: workers }, async () => {
            while (cursor < items.length) {
                const index = cursor;
                cursor += 1;
                results[index] = await fn(items[index]!, index);
            }
        }),
    );
    return results;
}
