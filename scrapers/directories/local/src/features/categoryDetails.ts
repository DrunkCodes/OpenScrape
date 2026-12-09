import type { ActorInput, RunContext } from '../types.js';
import type { LocalClient } from '../utils/localClient.js';
import { categoryFromUrl } from '../utils/localClient.js';
import { mapTopPick } from '../utils/mapping.js';
import { URL_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

export async function runCategoryDetails(
    input: ActorInput,
    client: LocalClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const urls = (input.categoryUrls ?? []).map((u) => u.trim()).filter(Boolean);
    if (!urls.length) {
        ctx.log.warning(LogMessages.detailsSkip);
        return;
    }
    ctx.log.info(LogMessages.detailsStart(urls.length));

    let saved = 0;
    await mapWithConcurrency(urls, URL_CONCURRENCY, async (url) => {
        if (!(await state.canContinue(maxItems))) return;
        try {
            const result = await client.getCategoryTopPicks(url);
            if (!result || !result.picks.length) {
                ctx.log.warning(LogMessages.detailsMissing(url));
                return;
            }
            const category = categoryFromUrl(url.split('#')[0].split('?')[0]);
            let position = 0;
            for (const pick of result.picks) {
                if (!(await state.canContinue(maxItems))) return;
                position += 1;
                const ok = await ctx.pushData(
                    mapTopPick(pick, category, url.split('#')[0].split('?')[0], position),
                    `details:${url}:${pick.product_name ?? position}`,
                );
                if (!ok) return;
                saved += 1;
            }
        } catch {
            ctx.log.warning(LogMessages.detailsFailed(url));
        }
    });
    ctx.log.info(LogMessages.detailsDone(saved));
}
