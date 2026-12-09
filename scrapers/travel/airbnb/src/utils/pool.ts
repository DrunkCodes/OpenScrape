/**
 * Concurrency helpers.
 *
 * A long run spends almost all of its wall time waiting on follow-up lookups,
 * so working on several at once is the single biggest speed-up available. The
 * `Pacer` is shared by the whole run and keeps the overall pace inside a fixed
 * band no matter how many workers are active — raising concurrency shortens a
 * run without changing how the run behaves or what it exports.
 */

export function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Shared spacer between outbound lookups. Owned by the whole run, not a worker.
 *
 * Adaptive: a run starts quick, the spacing widens on its own when the source
 * signals pressure (a temporary setback that forces a retry), and reclaims
 * speed as clean responses come back. A fast connection stays fast while a
 * struggling one protects itself — and whatever the spacing does, concurrency
 * changes how long a run takes, never what it exports.
 */
export class Pacer {
    private nextSlot = 0;
    private currentMs: number;

    constructor(
        private readonly minIntervalMs: number,
        private readonly maxIntervalMs: number = 1_200,
    ) {
        this.currentMs = Math.max(1, this.minIntervalMs);
    }

    /** Resolve when the next slot in the run-wide spacing budget is due. */
    async wait(): Promise<void> {
        if (this.minIntervalMs <= 0) return;

        const now = Date.now();
        const slot = Math.max(now, this.nextSlot);
        const jitter = Math.max(10, Math.round(this.currentMs * 0.35));
        this.nextSlot = slot + this.currentMs + Math.floor(Math.random() * jitter);

        const delay = slot - now;
        if (delay > 0) await sleep(delay);
    }

    /** The source signalled pressure — hand it a little more room (capped). */
    noteBusy(): void {
        const ceiling = Math.max(this.minIntervalMs, this.maxIntervalMs);
        this.currentMs = Math.min(ceiling, Math.round(this.currentMs * 1.8) + 40);
    }

    /** A clean response — cautiously reclaim speed. */
    noteSuccess(): void {
        if (this.currentMs <= this.minIntervalMs) return;
        this.currentMs = Math.max(this.minIntervalMs, Math.round(this.currentMs * 0.85));
    }
}

/**
 * Run `worker` over `items` with at most `concurrency` in flight.
 *
 * Workers pull from a shared cursor, so a slow item never blocks the rest.
 * Results must be written by index or into a synchronously-keyed structure so
 * output stays deterministic; a thrown worker error is swallowed because every
 * caller turns its own failures into a safe log line.
 */
export async function runPool<T>(
    items: readonly T[],
    concurrency: number,
    worker: (item: T, index: number) => Promise<void>,
): Promise<void> {
    if (!items.length) return;

    const workers = Math.max(1, Math.min(Math.floor(concurrency) || 1, items.length));
    let cursor = 0;

    const runners = Array.from({ length: workers }, async () => {
        for (;;) {
            const index = cursor;
            cursor += 1;
            if (index >= items.length) return;

            try {
                await worker(items[index], index);
            } catch {
                /* Callers log their own failures; one bad item never stops the pool. */
            }
        }
    });

    await Promise.all(runners);
}

/** Positive integer from an env var, else `fallback`. */
export function intFromEnv(name: string, fallback: number): number {
    const parsed = Number.parseInt(process.env[name] ?? '', 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/** The run-wide adaptive spacer, tunable from the environment. */
export function pacerFromEnv(): Pacer {
    const min = intFromEnv('COLLECTION_PACING_MS', 25);
    const max = intFromEnv('COLLECTION_PACING_MAX_MS', 1_200);
    return new Pacer(min, Math.max(min, max));
}
