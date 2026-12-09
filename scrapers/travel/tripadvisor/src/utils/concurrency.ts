/** Run an async mapper over items with bounded concurrency, preserving order. */
export async function mapWithConcurrency<T, R>(
    items: T[],
    limit: number,
    mapper: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
    const size = Math.max(1, limit);
    const results: R[] = new Array(items.length);
    let cursor = 0;

    const workers = Array.from({ length: Math.min(size, items.length) }, async () => {
        while (true) {
            const index = cursor;
            cursor += 1;
            if (index >= items.length) return;
            results[index] = await mapper(items[index], index);
        }
    });

    await Promise.all(workers);
    return results;
}

/**
 * Run an async mapper with bounded concurrency and hand each result over as soon
 * as it is ready, so callers can stream output instead of waiting for a whole
 * batch. `shouldContinue` is checked before more work is started, letting the
 * caller stop dispatching (a cap was reached, time ran out, …).
 */
export async function mapWithConcurrencyStreaming<T, R>(
    items: T[],
    limit: number,
    mapper: (item: T, index: number) => Promise<R>,
    onResult: (result: R, index: number) => Promise<void> | void,
    shouldContinue?: () => boolean,
): Promise<void> {
    const size = Math.max(1, limit);
    let cursor = 0;

    const workers = Array.from({ length: Math.min(size, items.length) }, async () => {
        while (true) {
            if (shouldContinue && !shouldContinue()) return;
            const index = cursor;
            cursor += 1;
            if (index >= items.length) return;
            const result = await mapper(items[index], index);
            await onResult(result, index);
        }
    });

    await Promise.all(workers);
}
