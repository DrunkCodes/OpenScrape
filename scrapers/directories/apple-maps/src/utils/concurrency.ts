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

export class Semaphore {
    private capacity: number;
    private running = 0;
    private queue: Array<() => void> = [];

    constructor(capacity: number) {
        this.capacity = Math.max(1, capacity);
    }

    async acquire(): Promise<void> {
        if (this.running < this.capacity) {
            this.running += 1;
            return;
        }
        await new Promise<void>((resolve) => {
            this.queue.push(resolve);
        });
        this.running += 1;
    }

    release(): void {
        this.running = Math.max(0, this.running - 1);
        const next = this.queue.shift();
        if (next) next();
    }

    async run<T>(fn: () => Promise<T>): Promise<T> {
        await this.acquire();
        try {
            return await fn();
        } finally {
            this.release();
        }
    }
}
