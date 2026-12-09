import type { ActorInput, RunContext } from '../types.js';
import type { TheRealRealClient } from '../utils/theRealRealClient.js';
import { mapSoldItem } from '../utils/mapping.js';
import { SELLER_CONCURRENCY, mapWithConcurrency, jitterPause } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';
import { safeErrorMessage } from '../utils/safeLog.js';

const PAGE_SIZE = 100;
const MAX_PAGES = 20;

interface SoldScope {
    label: string;
    sellerUsername: string | null;
    query: {
        keywords?: string;
        designerId?: string;
    };
}

/**
 * Completed listings for comps, margins, and sell-through. TheRealReal keeps
 * a site-wide sold archive, so scopes are search keywords (site-wide) and/or
 * designer slugs — whichever the run provides.
 */
export async function runSoldHistory(
    input: ActorInput,
    client: TheRealRealClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const keywords = (input.searchKeywords ?? []).map((k) => k.trim()).filter(Boolean);
    const designers = (input.sellerUsernames ?? []).map((v) => v.trim()).filter(Boolean);

    const scopes: SoldScope[] = [];
    for (const seller of designers) {
        const designer = client.resolveDesigner(seller);
        if (designer) {
            scopes.push({
                label: designer.name,
                sellerUsername: designer.slug,
                query: { designerId: designer.id },
            });
        } else {
            ctx.log.warning(LogMessages.soldNotFound(seller));
        }
    }
    for (const keyword of keywords) {
        scopes.push({ label: `"${keyword}"`, sellerUsername: null, query: { keywords: keyword } });
    }

    if (!scopes.length) {
        ctx.log.warning(LogMessages.soldSkip);
        return;
    }

    const maxSold = Math.min(Math.max(input.soldMaxItems ?? 30, 1), 500);
    const resolveDesigner = (id: string | null | undefined) => client.designerName(id);
    ctx.log.info(`Sold Comps: ${scopes.length} scope(s), up to ${maxSold} sold item(s) each`);

    await mapWithConcurrency(scopes, SELLER_CONCURRENCY, async (scope, scopeIndex) => {
        if (!(await state.canContinue(maxItems))) return;
        if (scopeIndex > 0) await jitterPause();
        ctx.log.info(LogMessages.soldStart(scope.label, maxSold));

        let offset = 0;
        let page = 0;
        let collected = 0;
        try {
            while (collected < maxSold && page < MAX_PAGES && (await state.canContinue(maxItems))) {
                page += 1;
                const result = await client.searchProducts({
                    ...scope.query,
                    availability: 'sold',
                    sort: 'sold:desc',
                    limit: Math.min(PAGE_SIZE, maxSold - collected),
                    offset,
                });
                if (!result.products.length) {
                    if (page === 1) ctx.log.info(LogMessages.soldNotFound(scope.label));
                    break;
                }
                ctx.log.info(LogMessages.soldPage(scope.label, page, result.products.length));

                for (const item of result.products) {
                    if (collected >= maxSold) break;
                    if (!(await state.canContinue(maxItems))) return;
                    collected += 1;
                    const record = mapSoldItem(item, scope.sellerUsername, collected, resolveDesigner);
                    const ok = await ctx.pushData(record, `sold:${scope.label}:${record.item_id ?? collected}`);
                    if (!ok) return;
                }
                if (!result.moreAvailable) break;
                offset = result.nextOffset;
                await jitterPause(200, 450);
            }
        } catch (error) {
            ctx.log.warning(`${LogMessages.soldFailed(scope.label)} (${safeErrorMessage(error)})`);
            return;
        }
        ctx.log.info(LogMessages.soldUserDone(scope.label, collected));
    });

    ctx.log.info(LogMessages.soldDone(await state.getTotalPushed()));
}
