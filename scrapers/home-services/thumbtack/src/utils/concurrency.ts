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

/** Split a list into fixed-size chunks. */
export function chunk<T>(items: readonly T[], size: number): T[][] {
    const step = Math.max(1, Math.floor(size));
    const out: T[][] = [];
    for (let i = 0; i < items.length; i += step) out.push(items.slice(i, i + step));
    return out;
}

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Small random pause — spreads parallel work so bursts stay gentle. */
export async function jitterPause(baseMs = 150): Promise<void> {
    await sleep(baseMs + Math.floor(Math.random() * baseMs));
}

/** Workers collecting one search task at once. */
export const TASK_CONCURRENCY = 3;
/** Lead-details enrichments running at once (network-bound, small payloads). */
export const DETAIL_CONCURRENCY = 5;
/** Explicit link lookups running at once. */
export const LOOKUP_CONCURRENCY = 4;
