import type { FeatureContext } from '../featureContext.js';
import { mapListingHit } from '../utils/mapping.js';
import { LogMessages } from '../utils/actorLog.js';
import { SELLER_CONCURRENCY, mapWithConcurrency, jitterBetween } from '../utils/concurrency.js';
import { safeErrorMessage } from '../utils/safeLog.js';
import { GrailedClientError } from '../utils/grailedClient.js';

/**
 * Sold Item Comps / History — completed and sold listings to calculate real
 * market comps, resale margins, and sell-through rates. Supports both
 * per-seller scans and direct keyword comp searches.
 */
export async function runSoldComps(fc: FeatureContext): Promise<void> {
    const { client, input, ctx, maxItems } = fc;

    const usernames = input.sellerUsernames;
    const keywords = input.soldKeywords;
    if (!usernames.length && !keywords.length) {
        ctx.log.warning(LogMessages.soldSkip);
        return;
    }

    const maxPerSeller = Math.min(Math.max(input.soldMaxItems ?? 30, 1), 200);

    // ── Keyword comps: search the sold market directly ─────────────────────
    if (keywords.length) {
        ctx.log.info(`Sold comps: ${keywords.length} keyword(s)`);
        await mapWithConcurrency(keywords, SELLER_CONCURRENCY, async (keyword, kwIndex) => {
            if (!(await ctx.state.canContinue(maxItems))) return;
            if (kwIndex > 0) await jitterBetween();

            ctx.log.info(LogMessages.soldSearchStart(keyword, maxPerSeller));

            let collected = 0;
            const hitsPerPage = Math.min(maxPerSeller, 100);
            const totalPages = Math.ceil(maxPerSeller / hitsPerPage);

            for (let page = 0; page < totalPages; page++) {
                if (!(await ctx.state.canContinue(maxItems))) break;

                const result = await client.search({
                    query: keyword,
                    sold: true,
                    hitsPerPage,
                    page,
                    minPrice: input.searchMinPrice ?? null,
                    maxPrice: input.searchMaxPrice ?? null,
                    designer: input.searchDesigner || null,
                    size: input.searchSize || null,
                    department: input.searchDepartment || null,
                });

                if (!result.hits.length) break;

                for (const hit of result.hits) {
                    if (collected >= maxPerSeller) break;
                    if (!(await ctx.state.canContinue(maxItems))) break;

                    const id = String(hit.objectID ?? '');
                    if (!id) continue;

                    collected += 1;
                    const record = mapListingHit(hit, 'sold_comps', keyword);
                    record.rank = collected;
                    const ok = await ctx.pushData(record, `sold:${id}`);
                    if (!ok) return;
                    await ctx.state.countFeature('sold_comps');
                }

                if (page + 1 >= result.nbPages) break;
            }

            ctx.log.info(LogMessages.soldUserDone(keyword, collected));
        });
    }

    // ── Per-seller comps: scan a seller's completed listings ────────────────
    if (usernames.length) {
        await mapWithConcurrency(usernames, SELLER_CONCURRENCY, async (username, sellerIndex) => {
            if (!(await ctx.state.canContinue(maxItems))) return;
            if (sellerIndex > 0) await jitterBetween();

            ctx.log.info(LogMessages.soldStart(username, maxPerSeller));

            try {
                const profile = await client.resolveSeller(username);
                const sellerId = Number(profile.id ?? 0) || null;
                if (sellerId == null) {
                    ctx.log.warning(LogMessages.sellerNotFound(username));
                    return;
                }

                let collected = 0;
                let page = 0;
                const maxScanPages = Math.min(25, Math.max(8, Math.ceil(maxPerSeller / 2) + 5));

                while (collected < maxPerSeller && page < maxScanPages) {
                    if (!(await ctx.state.canContinue(maxItems))) break;

                    // The completed catalog is searched by seller name; results are
                    // verified against the seller's identity before being kept.
                    const result = await client.search({
                        query: username,
                        sold: true,
                        hitsPerPage: 100,
                        page,
                    });
                    page += 1;

                    if (!result.hits.length) break;

                    let pageHits = 0;
                    for (const hit of result.hits) {
                        if (collected >= maxPerSeller) break;
                        if (!(await ctx.state.canContinue(maxItems))) break;

                        const id = String(hit.objectID ?? '');
                        if (!id) continue;
                        // Ownership check — only the seller's own completed listings
                        const hitSellerId = Number((hit.user as Record<string, unknown> | undefined)?.id ?? 0);
                        if (hitSellerId !== sellerId) continue;

                        collected += 1;
                        pageHits += 1;
                        const record = mapListingHit(hit, 'sold_comps', username);
                        record.rank = collected;
                        const ok = await ctx.pushData(record, `sold:${id}`);
                        if (!ok) return;
                        await ctx.state.countFeature('sold_comps');
                    }

                    ctx.log.info(LogMessages.soldPage(username, page, pageHits, collected));
                    if (page >= result.nbPages) break;
                }

                if (collected === 0) {
                    ctx.log.warning(LogMessages.soldNone(username));
                } else {
                    ctx.log.info(LogMessages.soldUserDone(username, collected));
                }
            } catch (e) {
                if (e instanceof GrailedClientError && e.kind === 'not_found') {
                    ctx.log.warning(LogMessages.sellerNotFound(username));
                } else {
                    ctx.log.warning(`Could not load sold comps: @${username} (${safeErrorMessage(e)})`);
                }
            }
        });
    }

    ctx.log.info(LogMessages.soldDone(await ctx.state.getTotalPushed()));
}
