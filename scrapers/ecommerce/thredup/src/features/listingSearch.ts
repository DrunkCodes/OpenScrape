import type { ActorInput, ListingSearchRecord, RunContext, SearchMetrics } from '../types.js';
import type { SearchFilters, ThredUpClient } from '../utils/thredupClient.js';
import { enrichSearchRecord, mapListingDetail, mapSearchItem, type SearchLabels } from '../utils/mapping.js';
import { KEYWORD_CONCURRENCY, DETAIL_CONCURRENCY, mapWithConcurrency, jitterPause } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

/** The marketplace serves at most 200 listings per page (verified). */
const PAGE_SIZE = 200;
const MAX_RESULTS_PER_KEYWORD = 1000;
/** Consecutive pages with no new listings before we treat the pool as drained. */
const MAX_EMPTY_PAGES = 3;
/** Hard page ceiling so a shifting result set can never loop forever. */
const MAX_PAGES = 80;

/**
 * Narrowing controls — what inventory the run is shopping for. These decide how
 * many listings exist, so the run reports the resulting pool size before it
 * collects: the achievable record count is never a surprise.
 */
const NARROWING_LABELS = [
    'Brand / designer',
    'Department',
    'Condition',
    'Min price',
    'Max price',
    'Listed within days',
] as const;

/** Narrowing controls the user currently has switched on. */
export function activeNarrowing(input: ActorInput): string[] {
    return NARROWING_LABELS.filter((label) => isNarrowingActive(label, input));
}

function isNarrowingActive(label: (typeof NARROWING_LABELS)[number], input: ActorInput): boolean {
    switch (label) {
        case 'Brand / designer': return Boolean(input.searchBrand);
        case 'Department': return Boolean(input.searchDepartment);
        case 'Condition': return Boolean(input.searchCondition);
        case 'Min price': return input.searchMinPrice != null;
        case 'Max price': return input.searchMaxPrice != null;
        case 'Listed within days': return input.searchListedWithinDays != null;
        default: return false;
    }
}

/** Grading labels currently switched on. Labels tag rows; they never drop them. */
export function activeLabels(input: ActorInput): string[] {
    const labels: string[] = [];
    if (input.labelLuxuryBrands === true) labels.push('luxury brand tier');
    if (input.labelMinDiscountPercent != null) labels.push('discount target');
    return labels;
}

/** The filter set that defines the search — no grading controls in here. */
function searchFilters(input: ActorInput): SearchFilters {
    return {
        brand: input.searchBrand || undefined,
        minPrice: input.searchMinPrice ?? undefined,
        maxPrice: input.searchMaxPrice ?? undefined,
        condition: input.searchCondition || undefined,
        department: input.searchDepartment || undefined,
        listedWithinDays: input.searchListedWithinDays ?? undefined,
    };
}

/**
 * Identifiers the marketplace groups in the luxury tier for one keyword + filter
 * set. Reads identity fields only. Returns what it could confirm: a partial set
 * merely leaves some rows untagged — it never removes a row.
 */
async function collectLuxuryIds(
    client: ThredUpClient,
    keyword: string,
    sortBy: string,
    filters: SearchFilters,
    amount: number,
    pageSize: number,
    ctx: RunContext,
): Promise<{ ids: Set<string>; total: number }> {
    const ids = new Set<string>();
    let total = 0;
    let page = 1;
    let maxPages = MAX_PAGES;

    while (page <= maxPages) {
        let result;
        try {
            result = await client.searchItemNumbers(keyword, {
                page,
                pageSize,
                sortBy,
                filters: { ...filters, luxeOnly: true },
            });
        } catch {
            ctx.log.warning(LogMessages.luxuryTagFailed(keyword));
            return { ids, total };
        }

        if (page === 1) {
            total = result.totalCount;
            // Every luxury listing that can appear in the rows we are about to
            // collect sits no deeper than `amount` in this grouping; a small slack
            // absorbs re-ranking between the two reads. The bound is therefore
            // complete without reading a grouping that is larger than the run.
            const bound = amount + Math.min(pageSize, 25);
            maxPages = Math.max(1, Math.min(MAX_PAGES, Math.ceil(Math.min(total, bound) / pageSize)));
        }
        if (!result.ids.length) break;
        for (const id of result.ids) ids.add(id);
        if (!result.moreAvailable || (total > 0 && ids.size >= total)) break;
        page += 1;
        await jitterPause(80, 200);
    }

    return { ids, total };
}

export async function runListingSearch(
    input: ActorInput,
    client: ThredUpClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
    /** Optional sink so the run summary can report volume and label metrics. */
    onMetrics?: (patch: Partial<SearchMetrics>) => void,
): Promise<void> {
    const keywords = (input.searchKeywords?.length
        ? input.searchKeywords
        : input.searchKeyword?.trim()
          ? [input.searchKeyword.trim()]
          : [])
        .map((k) => k.trim())
        .filter(Boolean);

    if (!keywords.length) {
        ctx.log.warning(LogMessages.searchSkipNoKeywords);
        return;
    }

    const amount = Math.min(Math.max(input.searchMaxResults ?? 10, 1), MAX_RESULTS_PER_KEYWORD);
    const fetchDetails = input.searchFetchFullDetails === true;
    const sortBy = input.searchSort ?? 'relevance';
    const filters = searchFilters(input);
    const labelsActive = activeLabels(input);
    const labelLuxury = input.labelLuxuryBrands === true;
    const labelDiscount = input.labelMinDiscountPercent ?? null;

    ctx.log.info(`Listing Search: ${keywords.length} keyword(s), up to ${amount} result(s) each`);
    if (labelsActive.length) {
        ctx.log.info(LogMessages.labelsActive(labelsActive));
    }

    // ── Volume projection ──────────────────────────────────────────────────
    // One tiny probe per keyword reads how many listings the keywords plus the
    // active narrowing filters can actually yield. Run size is then known
    // before a single record is charged, which keeps pricing predictable.
    const keywordPools: SearchMetrics['keywordPools'] = [];
    for (const [index, keyword] of keywords.entries()) {
        if (index > 0) await jitterPause(150, 350);
        try {
            const probe = await client.searchListings(keyword, { page: 1, pageSize: 1, sortBy, filters });
            // The luxury count arrives with the label pass below, which reads it
            // in the same call that resolves the tags — one fewer round trip.
            keywordPools.push({ keyword, available: probe.totalCount });
        } catch {
            ctx.log.warning(LogMessages.searchFailed(keyword));
        }
    }

    const projectedRows = Math.min(
        maxItems,
        keywordPools.reduce((sum, entry) => sum + Math.min(entry.available, amount), 0),
    );
    if (keywordPools.length) {
        const narrowers = activeNarrowing(input);
        ctx.log.info(LogMessages.volumeProjection(projectedRows, keywordPools.length, amount));
        for (const entry of keywordPools) {
            ctx.log.info(LogMessages.volumePerKeyword(entry.keyword, entry.available, Math.min(entry.available, amount)));
        }
        if (narrowers.length) {
            ctx.log.warning(LogMessages.narrowingActive(narrowers));
        } else {
            ctx.log.info(LogMessages.noNarrowing);
        }
    }
    onMetrics?.({ projectedRecords: projectedRows, keywordPools, labelsActive });

    const poolByKeyword = new Map(keywordPools.map((entry) => [entry.keyword, entry]));

    let luxuryTagged = 0;
    let discountTargets = 0;
    let searchRows = 0;

    await mapWithConcurrency(keywords, KEYWORD_CONCURRENCY, async (keyword, kwIndex) => {
        if (!(await state.canContinue(maxItems))) return;
        if (kwIndex > 0) await jitterPause();
        ctx.log.info(LogMessages.searchStart(keyword, amount));

        let collected = 0;
        let page = 1;
        let emptyPages = 0;
        let poolExhausted = false;
        // One stable page size for the whole keyword: page windows are derived
        // from page x size, so changing the size mid-pagination would re-read rows.
        const pageSize = Math.min(PAGE_SIZE, Math.max(amount, 20));
        // Page boundaries shift as the marketplace re-ranks results, so pages can
        // overlap. Count only listings we have not already seen for this keyword,
        // otherwise a request for 1000 would quietly deliver fewer unique rows.
        const seenIds = new Set<string>();
        const pending: ListingSearchRecord[] = [];
        let keywordLuxuryTagged = 0;

        // Grading labels are resolved before the first row is streamed, because
        // rows are written as they are discovered.
        let labels: SearchLabels | undefined;
        if (labelLuxury || labelDiscount != null) {
            labels = {};
            if (labelDiscount != null) labels.minDiscountPercent = labelDiscount;
            if (labelLuxury) {
                // Bound the label pass by what this run can still export, so a
                // capped run never pays for labels it will not write.
                const remaining = Math.max(1, maxItems - (await state.getTotalPushed()));
                const luxury = await collectLuxuryIds(
                    client,
                    keyword,
                    sortBy,
                    filters,
                    Math.min(amount, remaining),
                    pageSize,
                    ctx,
                );
                labels.luxuryIds = luxury.ids;
                // Publish the share before the first record is saved: this is the
                // number that makes a luxury-targeted run priceable.
                const pool = poolByKeyword.get(keyword);
                if (pool) pool.luxuryAvailable = luxury.total;
                // Only report what was actually learned — a failed pass warns once
                // instead of printing misleading zeroes.
                if (luxury.total > 0) {
                    ctx.log.info(LogMessages.luxuryScope(keyword, luxury.total, pool?.available ?? 0));
                }
                if (luxury.ids.size > 0) {
                    ctx.log.info(LogMessages.luxuryTagReady(keyword, luxury.ids.size));
                }
            }
        }

        while (collected < amount && page <= MAX_PAGES && emptyPages < MAX_EMPTY_PAGES
            && (await state.canContinue(maxItems))) {
            let result;
            try {
                result = await client.searchListings(keyword, { page, pageSize, sortBy, filters });
            } catch {
                // Transient outage: keep everything already streamed, move on.
                ctx.log.warning(LogMessages.searchFailed(keyword));
                return;
            }

            if (!result.listings.length) {
                if (page === 1) ctx.log.warning(LogMessages.searchNoResults(keyword));
                else ctx.log.info(LogMessages.searchNoMore(page));
                poolExhausted = true;
                break;
            }
            ctx.log.info(LogMessages.searchPage(page, result.listings.length, result.totalCount));

            // Narrowing filters define the search, so surface the real ceiling
            // instead of silently returning fewer rows than requested.
            if (page === 1 && result.totalCount < amount) {
                ctx.log.warning(LogMessages.searchLimited(keyword, result.totalCount, amount));
            }

            let freshOnPage = 0;
            for (const item of result.listings) {
                if (collected >= amount) break;
                if (!(await state.canContinue(maxItems))) break;

                const itemKey = String(item.itemNumber ?? '');
                if (itemKey && seenIds.has(itemKey)) continue;
                if (itemKey) seenIds.add(itemKey);

                freshOnPage += 1;
                collected += 1;
                const record = mapSearchItem(item, collected, keyword, result.totalCount, labels);

                if (record.is_luxury_brand === true) keywordLuxuryTagged += 1;
                if (record.meets_discount_target === true) discountTargets += 1;

                if (!fetchDetails) {
                    // Stream immediately — one row per discovered item, no buffering
                    const ok = await ctx.pushData(record, `search:${record.item_id ?? collected}`);
                    if (!ok) return;
                } else {
                    pending.push(record);
                }
            }

            emptyPages = freshOnPage === 0 ? emptyPages + 1 : 0;
            if (!result.moreAvailable) {
                poolExhausted = true;
                break;
            }
            page += 1;
            await jitterPause();
        }

        searchRows += collected;
        if (labelLuxury) {
            luxuryTagged += keywordLuxuryTagged;
            ctx.log.info(LogMessages.luxuryTagSummary(keyword, keywordLuxuryTagged, collected));
        }

        // Only worth reporting when the pool ran out before the requested count —
        // not when the run limit deliberately stopped us.
        if (collected < amount && poolExhausted && (await state.canContinue(maxItems))) {
            ctx.log.info(LogMessages.searchDrained(keyword, collected));
        }

        if (fetchDetails && pending.length && (await state.canContinue(maxItems))) {
            ctx.log.info(LogMessages.enrichStart(pending.length));
            let enriched = 0;
            await mapWithConcurrency(pending, DETAIL_CONCURRENCY, async (base) => {
                if (!(await state.canContinue(maxItems))) return;
                if (!base.item_id) {
                    await ctx.pushData(base, `search:${base.position}`);
                    return;
                }
                try {
                    const detail = await client.getListingDetail(base.item_id);
                    if (detail) {
                        // Enrich the SAME row — no duplicate output, nothing dropped
                        const merged = enrichSearchRecord(base, mapListingDetail(detail, base.item_url));
                        const ok = await ctx.pushData(merged, `search:${base.item_id}`);
                        if (ok) enriched += 1;
                    } else {
                        ctx.log.warning(LogMessages.enrichFailed(base.item_id));
                        await ctx.pushData(base, `search:${base.item_id}`);
                    }
                } catch {
                    ctx.log.warning(LogMessages.enrichFailed(base.item_id));
                    await ctx.pushData(base, `search:${base.item_id}`);
                }
            });
            ctx.log.info(LogMessages.enrichDone(enriched));
        }
    });

    const totalPushed = await state.getTotalPushed();
    onMetrics?.({
        luxuryTagged,
        luxuryShare: labelLuxury && searchRows > 0 ? Math.round((luxuryTagged / searchRows) * 1000) / 1000 : null,
        discountTargets,
    });

    ctx.log.info(LogMessages.searchDone(totalPushed));
}
