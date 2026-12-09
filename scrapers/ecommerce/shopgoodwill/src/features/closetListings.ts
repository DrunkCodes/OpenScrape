import type { RunContext } from '../types.js';
import type { SgwClient } from '../client/sgwClient.js';
import { getSellerListings } from '../client/api/sellers.js';
import { PAGE_SIZE } from '../client/api/search.js';
import { normalizeSearchItem } from '../client/normalize.js';
import { LogMessages } from '../utils/actorLog.js';
import { SELLER_CONCURRENCY, jitterDelay, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { safeErrorMessage } from '../utils/safeLog.js';

export async function runClosetListings(
    sellerIds: string[],
    options: {
        maxPerSeller: number;
        categories?: string;
        maxPages: number;
    },
    client: SgwClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    if (!sellerIds.length) {
        ctx.log.warning(LogMessages.closetSkip);
        return;
    }

    ctx.log.info(`Closet Listings: ${sellerIds.length} seller(s), up to ${SELLER_CONCURRENCY} in parallel`);

    await mapWithConcurrency(sellerIds, SELLER_CONCURRENCY, async (sellerId, index) => {
        if (!(await state.canContinue(maxItems))) return;

        const label = `seller ${sellerId}`;
        ctx.log.info(LogMessages.closetStart(label, options.maxPerSeller));
        const sessionSeed = `closet-${index}`;

        let collected = 0;
        let position = 0;

        for (let page = 1; page <= options.maxPages && collected < options.maxPerSeller; page += 1) {
            if (!(await state.canContinue(maxItems))) return;

            let items: import('../client/api/search.js').SearchItemRaw[];
            try {
                const result = await getSellerListings(client, {
                    sellerId,
                    pageNo: page,
                    categories: options.categories,
                    sessionSeed,
                });
                items = result.items;
            } catch (e) {
                ctx.log.warning(`Closet Listings for ${label} failed (${safeErrorMessage(e)})`);
                return;
            }

            if (!items.length) {
                ctx.log.info(LogMessages.closetEmpty(label, page));
                break;
            }
            ctx.log.info(LogMessages.closetPage(label, page, items.length));

            for (const item of items) {
                if (collected >= options.maxPerSeller) break;
                if (!(await state.canContinue(maxItems))) return;

                position += 1;
                const record = normalizeSearchItem(item, 'closet_listings', position);
                const id = record.listingId ?? `pos:${position}`;
                const ok = await ctx.pushData(record, `closet:${sellerId}:${id}`);
                if (!ok) return;
                collected += 1;
            }

            if (items.length < PAGE_SIZE) break;
            await jitterDelay(300);
        }

        ctx.log.info(LogMessages.closetSellerDone(label, collected));
    });

    ctx.log.info(LogMessages.closetDone(await state.getTotalPushed()));
}
