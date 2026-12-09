import type { ActorInput, RunContext } from '../types.js';
import type { JobserveClient } from '../utils/jobserveClient.js';
import { extractJobIdFromUrl, mapJobDetail, parseJobDetail } from '../utils/mapping.js';
import { URL_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

export async function runJobDetails(
    input: ActorInput,
    client: JobserveClient,
    market: string,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const ids = (input.jobIds ?? []).map((id) => id.trim().toUpperCase()).filter(Boolean);
    const urls = (input.jobUrls ?? []).map((url) => url.trim()).filter(Boolean);

    if (!ids.length && !urls.length) {
        ctx.log.warning(LogMessages.detailsSkip);
        return;
    }
    ctx.log.info(LogMessages.detailsStart(ids.length + urls.length));

    await mapWithConcurrency(ids, URL_CONCURRENCY, async (id) => {
        if (!(await state.canContinue(maxItems))) return;
        try {
            const resolved = await client.fetchJobDetailById(id);
            if (!resolved) {
                ctx.log.warning(LogMessages.detailsMissing(id));
                return;
            }
            const detail = parseJobDetail(resolved.html, market, resolved.url);
            if (!detail) {
                ctx.log.warning(LogMessages.detailsMissing(id));
                return;
            }
            const ok = await ctx.pushData(mapJobDetail(detail, resolved.url), `details:${detail.jobId ?? id}`);
            if (!ok) return;
        } catch {
            ctx.log.warning(LogMessages.detailsFailed(id));
        }
    });

    await mapWithConcurrency(urls, URL_CONCURRENCY, async (url) => {
        if (!(await state.canContinue(maxItems))) return;
        const id = extractJobIdFromUrl(url);
        try {
            const html = await client.fetchJobDetailPage(url);
            const detail = html ? parseJobDetail(html, market, url) : null;
            if (!detail) {
                ctx.log.warning(LogMessages.detailsMissing(id ?? url));
                return;
            }
            const ok = await ctx.pushData(mapJobDetail(detail, url), `details:${detail.jobId ?? id ?? url}`);
            if (!ok) return;
        } catch {
            ctx.log.warning(LogMessages.detailsFailed(id ?? url));
        }
    });
    ctx.log.info(LogMessages.detailsDone(await state.getTotalPushed()));
}
