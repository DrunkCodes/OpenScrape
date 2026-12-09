import type { ActorInput, RunContext } from '../types.js';
import type { EfinancialcareersClient } from '../utils/efinancialcareersClient.js';
import { detailPathForId } from '../utils/efinancialcareersClient.js';
import { extractJobIdFromUrl, mapJobDetail, parseJobDetail } from '../utils/mapping.js';
import { URL_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

export async function runJobDetails(
    input: ActorInput,
    client: EfinancialcareersClient,
    host: string,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const fromIds = (input.jobIds ?? [])
        .map((id) => extractJobIdFromUrl(id) ?? id.replace(/\D/g, ''))
        .map((id) => id.trim())
        .filter((id) => /^\d{5,}$/.test(id));
    const fromUrls = (input.jobUrls ?? [])
        .map((url) => ({ url, id: extractJobIdFromUrl(url) }))
        .filter((entry) => entry.id);

    const targets = [
        ...fromIds.map((id) => ({ url: `${client.baseUrl()}${detailPathForId(id)}`, id })),
        ...fromUrls as { url: string; id: string }[],
    ];

    if (!targets.length) {
        ctx.log.warning(LogMessages.detailsSkip);
        return;
    }
    ctx.log.info(LogMessages.detailsStart(targets.length));

    await mapWithConcurrency(targets, URL_CONCURRENCY, async ({ url, id }) => {
        if (!(await state.canContinue(maxItems))) return;
        try {
            const html = url === `${client.baseUrl()}${detailPathForId(id as string)}`
                ? await client.fetchJobDetail(id as string)
                : await client.fetchAbsoluteUrl(url);
            const detail = html ? parseJobDetail(html, host, url) : null;
            if (!detail) {
                ctx.log.warning(LogMessages.detailsMissing(id as string));
                return;
            }
            const ok = await ctx.pushData(mapJobDetail(detail, url), `details:${detail.jobId ?? id}`);
            if (!ok) return;
        } catch {
            ctx.log.warning(LogMessages.detailsFailed(id as string));
        }
    });
    ctx.log.info(LogMessages.detailsDone(await state.getTotalPushed()));
}
