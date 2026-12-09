import type { ActorInput, RunContext } from '../types.js';
import type { TheRealRealClient } from '../utils/theRealRealClient.js';
import { mapClosetItem } from '../utils/mapping.js';
import { SELLER_CONCURRENCY, mapWithConcurrency, jitterPause } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';
import { safeErrorMessage } from '../utils/safeLog.js';

const PAGE_SIZE = 100;
const MAX_PAGES = 20;

/**
 * Live inventory for designer "shops". TheRealReal has no public closet
 * surface, so the designer (brand) is the shared identity for this feature,
 * Seller Profile, and Sold Comps — featureType stays closet_listings.
 */
export async function runClosetListings(
    input: ActorInput,
    client: TheRealRealClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const sellers = (input.sellerUsernames ?? []).map((v) => v.trim()).filter(Boolean);
    if (!sellers.length) {
        ctx.log.warning(LogMessages.closetSkip);
        return;
    }

    const maxListings = Math.min(Math.max(input.sellerMaxListings ?? 30, 1), 200);
    const resolveDesigner = (id: string | null | undefined) => client.designerName(id);
    ctx.log.info(`Designer Inventory: ${sellers.length} designer(s), up to ${maxListings} item(s) each`);

    await mapWithConcurrency(sellers, SELLER_CONCURRENCY, async (seller, sellerIndex) => {
        if (!(await state.canContinue(maxItems))) return;
        if (sellerIndex > 0) await jitterPause();

        const designer = client.resolveDesigner(seller);
        if (!designer) {
            ctx.log.warning(LogMessages.closetNotFound(seller));
            return;
        }
        ctx.log.info(LogMessages.closetStart(designer.name, maxListings));

        let offset = 0;
        let page = 0;
        let collected = 0;
        try {
            while (collected < maxListings && page < MAX_PAGES && (await state.canContinue(maxItems))) {
                page += 1;
                const result = await client.searchProducts({
                    designerId: designer.id,
                    availability: 'available',
                    sort: 'default',
                    limit: Math.min(PAGE_SIZE, maxListings - collected),
                    offset,
                });
                if (!result.products.length) break;
                ctx.log.info(`${designer.name} page ${page}: ${result.products.length} listing(s)`);

                for (const item of result.products) {
                    if (collected >= maxListings) break;
                    if (!(await state.canContinue(maxItems))) return;
                    collected += 1;
                    const record = mapClosetItem(item, designer.slug, collected, resolveDesigner);
                    const ok = await ctx.pushData(record, `closet:${designer.slug}:${record.item_id ?? collected}`);
                    if (!ok) return;
                }
                if (!result.moreAvailable) break;
                offset = result.nextOffset;
                await jitterPause(200, 450);
            }
        } catch (error) {
            ctx.log.warning(`${LogMessages.closetFailed(designer.name)} (${safeErrorMessage(error)})`);
            return;
        }
        ctx.log.info(LogMessages.closetUserDone(designer.name, collected));
    });

    ctx.log.info(LogMessages.closetDone(await state.getTotalPushed()));
}
