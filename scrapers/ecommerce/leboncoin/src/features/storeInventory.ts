import type { ActorInput, RunContext } from '../types.js';
import type { LeboncoinClient } from '../utils/leboncoinClient.js';
import { mapStoreAd, s } from '../utils/mapping.js';
import { SELLER_CONCURRENCY, mapWithConcurrency, jitterPause } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

export async function runStoreInventory(
    input: ActorInput, client: LeboncoinClient, ctx: RunContext, state: RunState, maxItems: number,
): Promise<void> {
    const storeRefs = input.storeUrls ?? [];
    if (!storeRefs.length) { ctx.log.warning(LogMessages.storeSkip); return; }
    const maxListings = Math.min(Math.max(input.storeMaxListings ?? 30, 1), 500);
    ctx.log.info(`Store Inventory: ${storeRefs.length} store(s), up to ${maxListings} ads each`);

    await mapWithConcurrency(storeRefs, SELLER_CONCURRENCY, async (storeRef, storeIndex) => {
        if (!(await state.canContinue(maxItems))) return;
        if (storeIndex > 0) await jitterPause();

        ctx.log.info(LogMessages.storeStart(storeRef, maxListings));
        let page = 1;
        let collected = 0;

        while (collected < maxListings && (await state.canContinue(maxItems))) {
            const { data, adsData } = await client.getStore(storeRef, page);
            if (!adsData) { ctx.log.warning(LogMessages.storeNotFound(storeRef)); return; }

            const storeName = s((data ?? undefined)?.online_store_name);
            const result = client.parseStoreAds(adsData, page);
            if (!result.ads.length) break;
            ctx.log.info(LogMessages.storePage(storeRef, page, result.ads.length));

            for (const ad of result.ads) {
                if (collected >= maxListings) break;
                if (!(await state.canContinue(maxItems))) break;
                collected += 1;
                const record = mapStoreAd(ad, storeName, buildStoreUrl(storeRef), collected);
                const ok = await ctx.pushData(record, `store:${storeRef}:${record.ad_id ?? collected}`);
                if (!ok) return;
            }
            if (!result.moreAvailable || !result.nextPage) break;
            page = result.nextPage;
            await jitterPause();
        }
    });
    ctx.log.info(LogMessages.storeDone(await state.getTotalPushed()));
}

function buildStoreUrl(storeRef: string): string {
    if (/^https?:\/\//.test(storeRef)) return storeRef;
    return `https://www.leboncoin.fr/boutique/${storeRef}/store.htm`;
}
