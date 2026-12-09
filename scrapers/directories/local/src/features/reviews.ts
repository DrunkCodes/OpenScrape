import type { ActorInput, RunContext } from '../types.js';
import type { LocalClient } from '../utils/localClient.js';
import { mapPageDetail } from '../utils/mapping.js';
import { URL_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

export async function runReviews(
    input: ActorInput,
    client: LocalClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const urls = (input.reviewUrls ?? []).map((u) => u.trim()).filter(Boolean);
    if (!urls.length) {
        ctx.log.warning(LogMessages.reviewsSkip);
        return;
    }
    ctx.log.info(LogMessages.reviewsStart(urls.length));

    let saved = 0;
    await mapWithConcurrency(urls, URL_CONCURRENCY, async (url) => {
        if (!(await state.canContinue(maxItems))) return;
        try {
            const detail = await client.getPageDetail(url);
            if (!detail) {
                ctx.log.warning(LogMessages.reviewsMissing(url));
                return;
            }
            const ok = await ctx.pushData(mapPageDetail(detail), `review:${detail.page_url}`);
            if (ok) saved += 1;
        } catch {
            ctx.log.warning(LogMessages.reviewsFailed(url));
        }
    });
    ctx.log.info(LogMessages.reviewsDone(saved));
}
