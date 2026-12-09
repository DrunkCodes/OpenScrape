import type { RunContext, SoldCompsRecord } from '../types.js';
import type { SgwClient } from '../client/sgwClient.js';
import { completedAuctions, PAGE_SIZE, type SearchItemRaw } from '../client/api/search.js';
import { normalizeSearchItem } from '../client/normalize.js';
import { LogMessages } from '../utils/actorLog.js';
import { KEYWORD_CONCURRENCY, jitterDelay, mapWithConcurrency } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { safeErrorMessage } from '../utils/safeLog.js';

/** Map an enriched search row into a sold-comps row. */
function toSoldCompsRecord(
    base: ReturnType<typeof normalizeSearchItem>,
    position: number,
): SoldCompsRecord {
    return {
        featureType: 'sold_comps',
        scrapedAt: base.scrapedAt,
        url: base.url,
        listingId: base.listingId,
        title: base.title,
        shortDescription: base.shortDescription,
        price: base.price,
        currentBid: base.currentBid,
        startingBid: base.startingBid,
        currency: base.currency,
        brand: base.brand,
        size: base.size,
        condition: base.condition,
        color: base.color,
        material: base.material,
        styleTags: base.styleTags,
        category: base.category,
        subCategory: base.subCategory,
        categoryPath: base.categoryPath,
        imageUrl: base.imageUrl,
        bidCount: base.bidCount,
        listingType: base.listingType,
        startTime: base.startTime,
        endTime: base.endTime,
        soldAt: base.soldAt ?? base.endTime,
        isSold: true,
        sellerName: base.sellerName,
        sellerId: base.sellerId,
        position,
        detailsFetched: base.detailsFetched,
    };
}

export async function runSoldComps(
    keywords: string[],
    sellerIds: string[],
    options: {
        daysBack: number;
        maxItems: number;
    },
    client: SgwClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const effectiveKeywords = keywords.length ? keywords : [''];
    if (!keywords.length && !sellerIds.length) {
        ctx.log.warning(LogMessages.soldSkip);
        return;
    }

    ctx.log.info(LogMessages.soldStart(options.maxItems, options.daysBack));
    if (keywords.length) {
        ctx.log.info(`Sold Comps: ${keywords.length} keyword(s), up to ${KEYWORD_CONCURRENCY} in parallel`);
    }

    const totalSaved = { count: 0 };

    await mapWithConcurrency(effectiveKeywords, KEYWORD_CONCURRENCY, async (keyword, index) => {
        if (!(await state.canContinue(maxItems))) return;
        if (keyword) ctx.log.info(LogMessages.soldKeyword(keyword));
        const sessionSeed = `sold-${index}`;

        let page = 0;
        let collected = 0;
        let position = 0;

        while (collected < options.maxItems && page < 25 && (await state.canContinue(maxItems))) {
            page += 1;

            let items: SearchItemRaw[];
            try {
                const result = await completedAuctions(client, {
                    daysBack: options.daysBack,
                    pageNo: page,
                    keywords: keyword || undefined,
                    sellerIds: sellerIds.length ? sellerIds.join(',') : undefined,
                    sessionSeed,
                });
                items = result.items;
            } catch (e) {
                ctx.log.warning(`Sold comps collection failed (${safeErrorMessage(e)})`);
                return;
            }

            if (!items.length) {
                ctx.log.info(LogMessages.soldEmptyPage(page));
                break;
            }
            ctx.log.info(LogMessages.soldPage(page, items.length, totalSaved.count + collected));

            for (const item of items) {
                if (collected >= options.maxItems) break;
                if (!(await state.canContinue(maxItems))) return;

                position += 1;
                const base = normalizeSearchItem(item, 'listing_search', position);
                const record = toSoldCompsRecord(base, position);
                const id = record.listingId ?? `pos:${position}`;
                const ok = await ctx.pushData(record, `sold:${id}`);
                if (!ok) return;
                collected += 1;
            }

            if (items.length < PAGE_SIZE) break;
            await jitterDelay(300);
        }

        totalSaved.count += collected;
        await jitterDelay(400);
    });

    if (totalSaved.count === 0) ctx.log.info(LogMessages.soldNone);
    ctx.log.info(LogMessages.soldDone(await state.getTotalPushed()));
}
