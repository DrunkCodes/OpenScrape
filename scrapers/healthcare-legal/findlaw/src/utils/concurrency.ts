/**
 * Concurrency limits, tuned the same way as the reference actor:
 *  - TASK: location combinations read in parallel (independent result sets)
 *  - DETAIL: lead-detail jobs run in parallel within one result batch
 *  - SITE: parallel page reads inside a single practice-site visit
 *
 * Independent jobs are started together rather than one after another. The
 * session pool (see `PROXY_POOL_SIZE`) is sized to match DETAIL so parallel
 * jobs never queue behind each other. All limits stay modest so 512 MB runs
 * remain safe.
 */
export const SEARCH_TASK_CONCURRENCY = 4;
/**
 * Profile reads run in their own pool, so this width has to be wide enough to
 * clear a batch in one pass (a narrow width costs a whole extra round of
 * waiting) but no wider than the session pool can serve. Measured on live runs:
 * 4 was leaving every batch half-finished, 8 clears it — and going wider than
 * the session pool starves the reads instead of helping them.
 */
export const LEAD_DETAIL_CONCURRENCY = 8;
/**
 * The contact hunt on a practice's own site is the slow half of a lead-detail
 * row, so it gets its own wider pool. Measured on live runs it scales cleanly
 * this far while the reads above stay fast.
 */
export const SITE_VISIT_CONCURRENCY = 8;
export const SITE_CRAWL_CONCURRENCY = 4;

/**
 * Execute async tasks with a concurrency limit.
 * Returns results in the same order as the input tasks.
 */
export async function mapWithConcurrency<T, R>(
    items: T[],
    concurrency: number,
    fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
    const results: R[] = new Array(items.length);
    let nextIndex = 0;
    let activeCount = 0;

    return new Promise<R[]>((resolve) => {
        function scheduleNext(): void {
            while (activeCount < concurrency && nextIndex < items.length) {
                const currentIndex = nextIndex++;
                activeCount += 1;

                fn(items[currentIndex], currentIndex)
                    .then((result) => {
                        results[currentIndex] = result;
                        activeCount -= 1;
                        scheduleNext();
                    })
                    .catch(() => {
                        activeCount -= 1;
                        scheduleNext();
                    });
            }

            if (activeCount === 0) {
                resolve(results);
            }
        }

        scheduleNext();
    });
}

export function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}
