import type { ActorInput, RunContext } from '../types.js';
import type { LeboncoinClient } from '../utils/leboncoinClient.js';
import { mapSellerProfile } from '../utils/mapping.js';
import { SELLER_CONCURRENCY, mapWithConcurrency, jitterPause } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

export async function runSellerProfile(
    input: ActorInput, client: LeboncoinClient, ctx: RunContext, state: RunState, maxItems: number,
): Promise<void> {
    const storeRefs = input.storeUrls ?? [];
    if (!storeRefs.length) { ctx.log.warning(LogMessages.sellerProfileSkip); return; }
    ctx.log.info(`Seller Profile: fetching ${storeRefs.length} profile(s)`);

    await mapWithConcurrency(storeRefs, SELLER_CONCURRENCY, async (storeRef, index) => {
        if (!(await state.canContinue(maxItems))) return;
        if (index > 0) await jitterPause();
        ctx.log.info(LogMessages.sellerProfileStart(storeRef));
        try {
            const { data, adsData } = await client.getStore(storeRef, 1);
            if (!data && !adsData) { ctx.log.warning(LogMessages.sellerProfileFailed(storeRef)); return; }
            const withTotal = data
                ? { ...data, ads_total: data.ads_total ?? (adsData as Record<string, unknown> | null)?.total }
                : (adsData ? { ads_total: (adsData as Record<string, unknown>).total } : null);
            const record = mapSellerProfile(withTotal, storeRef, buildStoreUrl(storeRef));
            const ok = await ctx.pushData(record, `profile:${storeRef}`);
            if (!ok) return;
        } catch {
            ctx.log.warning(LogMessages.sellerProfileFailed(storeRef));
        }
    });
    ctx.log.info(LogMessages.sellerProfileDone(await state.getTotalPushed()));
}

function buildStoreUrl(storeRef: string): string {
    if (/^https?:\/\//.test(storeRef)) return storeRef;
    return `https://www.leboncoin.fr/boutique/${storeRef}/store.htm`;
}
