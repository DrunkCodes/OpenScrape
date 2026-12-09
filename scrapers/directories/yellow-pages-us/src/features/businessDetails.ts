import type { ActorInput, BusinessRecord, RunContext } from '../types.js';
import type { YellowPagesClient } from '../utils/yellowpagesClient.js';
import { businessIdFromUrl, toBusinessRecord, type ParsedBusiness } from '../utils/mapping.js';
import { DETAIL_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';
import { enrichWithLeadDetails } from './leadDetails.js';

export async function runBusinessDetails(
    input: ActorInput,
    client: YellowPagesClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const urls = (input.businessUrls ?? []).filter(Boolean);
    if (!urls.length) { ctx.log.warning(LogMessages.detailsSkip); return; }

    const enrichLead = input.enrichLeadDetails === true;
    ctx.log.info(LogMessages.detailsStart(urls.length));
    const before = await state.getTotalPushed();

    await mapWithConcurrency(urls, DETAIL_CONCURRENCY, async (url) => {
        if (!(await state.canContinue(maxItems))) return;
        try {
            const outcome = await client.getBusinessDetail(url);
            if (!outcome.business) {
                ctx.log.warning(outcome.blocked || outcome.failed ? LogMessages.detailsFailed(url) : LogMessages.detailsMissing(url));
                return;
            }

            let record: BusinessRecord = toBusinessRecord(outcome.business as ParsedBusiness, {
                featureType: 'business_details',
                detailsFetched: true,
            });
            if (!record.business_id) record.business_id = businessIdFromUrl(url);

            if (enrichLead) {
                record = await enrichWithLeadDetails(record, client, {
                    maxSitePages: input.leadDetailsSiteLookups ?? 3,
                });
            }

            await ctx.pushData(record, `detail:${record.business_id ?? url}`);
        } catch {
            ctx.log.warning(LogMessages.detailsFailed(url));
        }
    });

    ctx.log.info(LogMessages.detailsDone((await state.getTotalPushed()) - before));
}
