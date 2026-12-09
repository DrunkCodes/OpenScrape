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

/** Bounded parallel slots for independent per-record work. */
export class Semaphore {
    private running = 0;
    private readonly queue: Array<() => void> = [];

    constructor(private readonly capacity: number) {}

    async run<T>(fn: () => Promise<T>): Promise<T> {
        if (this.running >= this.capacity) {
            await new Promise<void>((resolve) => this.queue.push(resolve));
        }
        this.running += 1;
        try {
            return await fn();
        } finally {
            this.running -= 1;
            const next = this.queue.shift();
            if (next) next();
        }
    }
}

/**
 * Parallel limits. Search tasks run a few at a time so results start streaming
 * immediately; per-place profile work fans out a little wider because every
 * place is independent.
 */
export const KEYWORD_CONCURRENCY = 3;
export const DETAIL_CONCURRENCY = 4;
export const URL_CONCURRENCY = 3;

/** Small randomized pause between work chunks. */
export async function jitterPause(minMs = 120, maxMs = 320): Promise<void> {
    const ms = minMs + Math.floor(Math.random() * (maxMs - minMs));
    await new Promise((resolve) => setTimeout(resolve, ms));
}
