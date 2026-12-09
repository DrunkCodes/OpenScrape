import type { ActorInput, ListingSearchRecord, RunContext, SearchTask } from '../types.js';
import type { KijijiClient } from '../utils/kijijiClient.js';
import { mapSearchItem, mapListingDetail } from '../utils/mapping.js';
import { resolveCategoryIds, resolveLocationIds } from '../utils/categoryTree.js';
import { KEYWORD_CONCURRENCY, DETAIL_CONCURRENCY, mapWithConcurrency, jitterPause } from '../utils/concurrency.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';

const PAGE_SIZE = 40;

/** Freshness window (days) for the is_newly_listed tag. Configurable via input. */
const DEFAULT_FRESHNESS_DAYS = 7;

/** Age of a listing in whole days; null when the date is unknown. */
function ageInDays(createdAt: string | null): number | null {
    if (!createdAt) return null;
    const ts = new Date(createdAt).getTime();
    if (!Number.isFinite(ts)) return null;
    return Math.floor((Date.now() - ts) / 86400000);
}

function isWithinFreshnessWindow(createdAt: string | null, maxAgeDays?: number): boolean {
    const age = ageInDays(createdAt);
    if (age == null) return false;
    return age <= (maxAgeDays ?? DEFAULT_FRESHNESS_DAYS);
}

/**
 * One search pass: a keyword with its resolved location/category scope.
 * Built 1:1 from structured search tasks when provided; otherwise derived
 * from the legacy flat keyword list × global category/location selections,
 * so both input styles behave identically.
 */
interface SearchPass {
    keyword: string;
    maxResults: number;
    locationInput: string;
    categoryInput: string;
    locationId: string;
    categoryId: string;
}

export async function runListingSearch(
    input: ActorInput,
    client: KijijiClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const tasks: SearchTask[] = input.searchTasks?.length ? input.searchTasks : [];
    const legacyKeywords = (input.searchKeywords?.length
        ? input.searchKeywords
        : input.searchKeyword?.trim()
          ? [input.searchKeyword.trim()]
          : [])
        .map((k) => k.trim())
        .filter(Boolean);

    const defaultAmount = Math.min(Math.max(input.searchMaxResults ?? 10, 1), 200);
    const fetchDetails = input.searchFetchFullDetails === true;
    const alertMode = input.newlyListedOnly === true;

    const categoryInputs = input.searchCategories?.length ? input.searchCategories : [];
    const locationInputs = input.searchLocations?.length ? input.searchLocations : [];

    // Resolve every scope up front, once per run (taxonomy caches after that).
    const [globalCategoryIds, globalLocationIds, ...taskScopeLists] = await Promise.all([
        resolveCategoryIds(client, categoryInputs),
        resolveLocationIds(client, locationInputs),
        ...tasks.map((t) =>
            Promise.all([
                t.category ? resolveCategoryIds(client, [t.category]) : Promise.resolve([] as string[]),
                t.location ? resolveLocationIds(client, [t.location]) : Promise.resolve([] as string[]),
            ]).then(([c, l]) => ({ categoryId: c[0], locationId: l[0] })),
        ),
    ]);
    const taskScopes = taskScopeLists as Array<{ categoryId: string; locationId: string }>;

    const passes: SearchPass[] = [];
    if (tasks.length) {
        tasks.forEach((task, i) => {
            passes.push({
                keyword: task.keyword,
                maxResults: task.maxResults ?? defaultAmount,
                locationInput: task.location ?? '',
                categoryInput: task.category ?? '',
                locationId: taskScopes[i]?.locationId ?? '',
                categoryId: taskScopes[i]?.categoryId ?? '',
            });
        });
    } else {
        const locationScopes = globalLocationIds.length ? globalLocationIds : [''];
        const categoryScopes = globalCategoryIds.length ? globalCategoryIds : [''];
        for (const keyword of legacyKeywords) {
            for (const locationId of locationScopes) {
                for (const categoryId of categoryScopes) {
                    passes.push({
                        keyword,
                        maxResults: defaultAmount,
                        locationInput: locationInputs[locationScopes.indexOf(locationId)] ?? '',
                        categoryInput: categoryInputs[categoryScopes.indexOf(categoryId)] ?? '',
                        locationId,
                        categoryId,
                    });
                }
            }
        }
    }

    if (!passes.length) {
        ctx.log.warning(LogMessages.searchSkipNoKeywords);
        return;
    }

    if (categoryInputs.length && !globalCategoryIds.length) {
        ctx.log.warning(`Category scope: no match for "${categoryInputs.join('", "')}" — searching all categories`);
    }
    if (locationInputs.length && !globalLocationIds.length) {
        ctx.log.warning(`Location scope: no match for "${locationInputs.join('", "')}" — searching all of Canada`);
    }
    for (const pass of passes) {
        if (pass.locationInput && !pass.locationId) {
            ctx.log.warning(`Location scope: no match for "${pass.locationInput}" — searching all of Canada`);
        }
        if (pass.categoryInput && !pass.categoryId) {
            ctx.log.warning(`Category scope: no match for "${pass.categoryInput}" — searching all categories`);
        }
    }
    if (alertMode) {
        ctx.log.info('Alert mode: results sorted newest-first — nothing is filtered; '
            + `is_newly_listed flags listings posted within ${input.searchMaxAgeDays ?? DEFAULT_FRESHNESS_DAYS} day(s)`);
    }

    // Concurrency groups: one group per search task (structured mode) or per
    // keyword (legacy mode), so sibling passes of a keyword run back-to-back.
    const groups: SearchPass[][] = tasks.length
        ? passes.map((p) => [p])
        : legacyKeywords.map((kw) => passes.filter((p) => p.keyword === kw));

    ctx.log.info(`Listing Search: ${passes.length} search pass(es) in ${groups.length} group(s)`);

    await mapWithConcurrency(groups, KEYWORD_CONCURRENCY, async (group, groupIndex) => {
        if (!(await state.canContinue(maxItems))) return;
        if (groupIndex > 0) await jitterPause();

        const pending: ListingSearchRecord[] = [];

        for (const pass of group) {
            if (!(await state.canContinue(maxItems))) return;
            const taskLabel = [pass.keyword, pass.locationInput, pass.categoryInput].filter(Boolean).join(' · ');
            ctx.log.info(LogMessages.searchTaskStart(taskLabel, pass.maxResults));

            let offset = 0;
            let collected = 0;

            while (collected < pass.maxResults && (await state.canContinue(maxItems))) {
                const result = await client.searchListings({
                    keywords: pass.keyword,
                    categoryId: pass.categoryId || undefined,
                    locationId: pass.locationId || undefined,
                    minPrice: input.searchMinPrice ?? null,
                    maxPrice: input.searchMaxPrice ?? null,
                    priceType: input.searchPriceType ?? null,
                    // Owner/dealer/photo completeness are TAGS on every row
                    // (has_image / is_private_seller) — never filters, so run
                    // volume stays exactly what the task asked for.
                    // Alert mode always sorts newest-first regardless of the sort input
                    sortBy: alertMode ? 'newest' : (input.searchSort ?? null),
                    limit: Math.min(PAGE_SIZE, pass.maxResults - collected),
                    offset,
                });

                if (!result.listings.length) { ctx.log.info(LogMessages.searchNoMore(collected + 1)); break; }
                ctx.log.info(LogMessages.searchPage(offset + 1, result.listings.length));

                for (const item of result.listings) {
                    if (collected >= pass.maxResults) break;
                    if (!(await state.canContinue(maxItems))) break;
                    const record = mapSearchItem(item, collected + 1);

                    // Tags, never filters: every discovered listing is saved with its
                    // freshness attached, so run volume stays exactly what was asked
                    // for. Consumers filter on the tags downstream — the actor doesn't.
                    record.is_newly_listed = isWithinFreshnessWindow(record.created_at, input.searchMaxAgeDays);
                    record.posted_age_days = ageInDays(record.created_at);

                    collected += 1;

                    if (!fetchDetails) {
                        // Stream immediately: one row per discovered item, no buffering
                        const ok = await ctx.pushData(record, `search:${record.item_id ?? collected}`);
                        if (!ok) return;
                    } else {
                        pending.push(record);
                    }
                }

                if (collected >= pass.maxResults) break;
                if (result.listings.length < Math.min(PAGE_SIZE, pass.maxResults - collected)) break;
                offset += result.listings.length;
                await jitterPause();
            }

            // Volume transparency: when a task returns fewer rows than its cap,
            // say so explicitly — the marketplace had nothing more to give for
            // this keyword + scope (maxResults is a ceiling, not a promise).
            if (collected < pass.maxResults) {
                ctx.log.info(`Task "${taskLabel}" yielded ${collected} of up to ${pass.maxResults} — the marketplace had no more matches for this scope`);
            }
        }

        if (fetchDetails && pending.length && (await state.canContinue(maxItems))) {
            ctx.log.info(LogMessages.enrichStart(pending.length));
            let enriched = 0;
            await mapWithConcurrency(pending, DETAIL_CONCURRENCY, async (base) => {
                if (!(await state.canContinue(maxItems))) return;
                if (!base.item_id) { await ctx.pushData(base, `search:${base.position}`); return; }
                try {
                    const detail = await client.getListingDetail(base.item_id);
                    if (detail) {
                        const full = mapListingDetail(detail, base.item_url);
                        // Enrich the SAME search row — no duplicates, nothing filtered out
                        const merged: ListingSearchRecord = {
                            ...base,
                            title: full.title ?? base.title,
                            description: full.description ?? base.description,
                            main_image_url: full.main_image_url ?? base.main_image_url,
                            additional_image_urls: full.additional_image_urls.length ? full.additional_image_urls : base.additional_image_urls,
                            status: full.status ?? base.status,
                            current_price: full.current_price ?? base.current_price,
                            original_price: full.original_price ?? base.original_price,
                            currency: full.currency ?? base.currency,
                            discount_percentage: full.discount_percentage ?? base.discount_percentage,
                            price_drop_amount: full.price_drop_amount ?? base.price_drop_amount,
                            price_type: full.price_type ?? base.price_type,
                            brand: full.brand ?? base.brand,
                            size: full.size ?? base.size,
                            condition: full.condition ?? base.condition,
                            category: full.category ?? base.category,
                            color: full.color ?? base.color,
                            style_tags: full.style_tags.length ? full.style_tags : base.style_tags,
                            material: full.material ?? base.material,
                            created_at: full.created_at ?? base.created_at,
                            updated_at: full.updated_at ?? base.updated_at,
                            views_count: full.views_count ?? base.views_count,
                            seller_verified: full.seller_verified ?? base.seller_verified,
                            seller_location: full.seller_location ?? base.seller_location,
                            is_sold: full.is_sold,
                            detailsFetched: true,
                        };
                        const ok = await ctx.pushData(merged, `search:${base.item_id}`);
                        if (ok) enriched += 1;
                    } else {
                        // Enrichment unavailable for this item — still save the card
                        await ctx.pushData(base, `search:${base.item_id}`);
                    }
                } catch {
                    ctx.log.warning(LogMessages.enrichFailed(base.item_id ?? 'unknown'));
                    await ctx.pushData(base, `search:${base.item_id}`);
                }
            });
            ctx.log.info(LogMessages.enrichDone(enriched));
        }
    });
    ctx.log.info(LogMessages.searchDone(await state.getTotalPushed()));
}
