export async function mapWithConcurrency<T>(
    items: T[],
    concurrency: number,
    worker: (item: T, index: number) => Promise<void>,
): Promise<void> {
    if (!items.length) return;
    const limit = Math.max(1, concurrency);
    let nextIndex = 0;

    async function runWorker(): Promise<void> {
        while (true) {
            const current = nextIndex;
            nextIndex += 1;
            if (current >= items.length) return;
            await worker(items[current], current);
        }
    }

    await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => runWorker()));
}