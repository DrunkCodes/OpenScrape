import type { ActorInput, RunContext } from '../types.js';
import type { MerchantCircleClient } from '../utils/merchantcircleClient.js';
import { mapBusinessProfile } from '../utils/mapping.js';
import { URL_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

export async function runBusinessDetails(
    input: ActorInput,
    client: MerchantCircleClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const urls = (input.businessUrls ?? []).map((u) => u.trim()).filter(Boolean);
    if (!urls.length) {
        ctx.log.warning(LogMessages.detailsSkip);
        return;
    }
    ctx.log.info(LogMessages.detailsStart(urls.length));
    const discoverEmails = input.discoverEmails === true;

    let saved = 0;
    await mapWithConcurrency(urls, URL_CONCURRENCY, async (url) => {
        if (!(await state.canContinue(maxItems))) return;
        try {
            const profile = await client.getBusinessProfile(url);
            if (!profile) {
                ctx.log.warning(LogMessages.detailsMissing(url));
                return;
            }
            const record = mapBusinessProfile(profile);
            if (discoverEmails && !record.email && record.website) {
                const found = await client.discoverEmailFromWebsite(record.website);
                if (found) record.email = found;
            }
            const ok = await ctx.pushData(record, `details:${profile.business_id ?? url}`);
            if (ok) saved += 1;
        } catch {
            ctx.log.warning(LogMessages.detailsFailed(url));
        }
    });
    ctx.log.info(LogMessages.detailsDone(saved));
}
