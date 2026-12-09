import type { ActorInput, RunContext } from '../types.js';
import type { VestiaireClient } from '../utils/vestiaireClient.js';
import { mapClosetItem } from '../utils/mapping.js';
import { SELLER_CONCURRENCY, mapWithConcurrency, jitterPause } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

export async function runClosetListings(
    input: ActorInput, client: VestiaireClient, ctx: RunContext, state: RunState, maxItems: number,
): Promise<void> {
    const sellers = input.sellerUsernames ?? [];
    if (!sellers.length) { ctx.log.warning(LogMessages.closetSkip); return; }
    const maxListings = Math.min(Math.max(input.sellerMaxListings ?? 30, 1), 500);
    ctx.log.info(`Seller Inventory: ${sellers.length} seller(s), up to ${maxListings} items each`);

    await mapWithConcurrency(sellers, SELLER_CONCURRENCY, async (identity, sellerIndex) => {
        if (!(await state.canContinue(maxItems))) return;
        if (sellerIndex > 0) await jitterPause();
        ctx.log.info(LogMessages.closetStart(identity, maxListings));

        const { cards, total, throttled } = await client.memberInventory(identity, maxListings);
        if (!cards.length) {
            if (throttled) {
                ctx.log.warning(LogMessages.searchThrottled(`@${identity}`));
                await client.refreshSessions();
                const retry = await client.memberInventory(identity, maxListings);
                if (retry.cards.length) {
                    let position = 0;
                    for (const card of retry.cards) {
                        if (!(await state.canContinue(maxItems))) return;
                        position += 1;
                        const record = mapClosetItem(card, identity, position);
                        const ok = await ctx.pushData(record, `closet:${identity}:${record.item_id ?? position}`);
                        if (!ok) return;
                    }
                    ctx.log.info(LogMessages.closetUserDone(identity, position));
                    return;
                }
            }
            ctx.log.warning(LogMessages.closetNotFound(identity));
            return;
        }
        if (total != null) ctx.log.info(`@${identity}: ${total} item(s) listed`);

        let position = 0;
        for (const card of cards) {
            if (!(await state.canContinue(maxItems))) return;
            position += 1;
            const record = mapClosetItem(card, identity, position);
            const ok = await ctx.pushData(record, `closet:${identity}:${record.item_id ?? position}`);
            if (!ok) return;
        }
        ctx.log.info(LogMessages.closetUserDone(identity, position));
    });
    ctx.log.info(LogMessages.closetDone(await state.getTotalPushed()));
}
