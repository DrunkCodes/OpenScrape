import { parseSearchQuery } from '../normalizeInput.js';
import {
    appendSearchPageToUrl,
    hasNextSearchPage,
    parseBusinessSearchResults,
    type ParsedSearchBusiness,
} from '../parsers/businessSearch.js';
import { buildYelpSearchUrl, searchFiltersFromInput } from '../config/yelpSearchFilters.js';
import type { ActorInput, BusinessSearchRecord, RunContext } from '../types.js';
import type { YelpClient } from '../utils/yelpClient.js';
import { applyBusinessFilters, businessFiltersFromInput } from '../utils/filters.js';
import { enrichContactProfile } from '../utils/contactEnrichment.js';
import { buildBusinessProfileCore } from '../utils/profileNormalizer.js';
import { nowIso } from '../utils/parsing.js';
import { parseBusinessDetails } from '../parsers/businessDetails.js';
import { ENRICH_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';

interface SearchTask {
    query: string;
    keyword: string;
    location: string;
    directUrl?: string;
}

function resolveSearchTasks(input: ActorInput): SearchTask[] {
    const tasks: SearchTask[] = [];

    for (const rawQuery of input.searchQueries ?? []) {
        const parsed = parseSearchQuery(rawQuery);
        tasks.push({ query: parsed.raw, keyword: parsed.keyword, location: parsed.location });
    }

    for (const url of input.searchUrls ?? []) {
        tasks.push({ query: url, keyword: '', location: '', directUrl: url });
    }

    return tasks;
}

function buildTaskSearchUrl(task: SearchTask, input: ActorInput, page: number, accessLocale?: string): string {
    if (task.directUrl) return appendSearchPageToUrl(task.directUrl, page);

    const filters = { ...searchFiltersFromInput(input), page };
    return buildYelpSearchUrl({
        keyword: task.keyword,
        location: task.location,
        locale: accessLocale ?? input.accessLocale ?? input.locale,
        filters,
    });
}

function dedupeKey(item: ParsedSearchBusiness): string {
    return item.encBizId ?? item.bizId ?? item.url ?? '';
}

function toSearchRecord(partial: ParsedSearchBusiness, query: string, locale: string): BusinessSearchRecord {
    const core = buildBusinessProfileCore(partial);
    return {
        ...core,
        featureType: 'business_search',
        locale,
        scrapedAt: nowIso(),
        url: core.url,
        query,
        position: partial.position,
        page: partial.page,
        isAd: partial.isAd,
        snippet: partial.snippet,
        distanceMiles: partial.distanceMiles,
        hoursSummary: partial.hoursSummary,
    };
}

/** Enrich a search result with a full HTTP detail fetch (phone + website + email). */
async function enrichViaHttp(
    partial: ParsedSearchBusiness,
    input: ActorInput,
    client: YelpClient,
    ctx: RunContext,
    locale: string,
): Promise<ParsedSearchBusiness> {
    if (!partial.url) return partial;
    try {
        const html = await client.fetchHtml(partial.url, {
            referer: `${resolveAccessLocaleBase(locale)}/`,
            sessionKey: `search_enrich_${partial.encBizId ?? partial.bizId ?? partial.url}`,
        });
        const details = parseBusinessDetails(null, { html, url: partial.url });
        if (!details) return partial;

        const merged: ParsedSearchBusiness = {
            ...partial,
            name: partial.name || details.name || '',
            encBizId: partial.encBizId ?? details.encBizId ?? null,
            bizId: partial.bizId ?? details.bizId ?? null,
            phone: details.phone ?? partial.phone ?? null,
            phoneE164: details.phoneE164 ?? partial.phoneE164 ?? null,
            website: details.website ?? partial.website ?? null,
            rating: details.rating ?? partial.rating ?? null,
            reviewCount: details.reviewCount ?? partial.reviewCount ?? null,
            categories: details.categories?.length ? details.categories : partial.categories,
            primaryCategory: details.primaryCategory ?? partial.primaryCategory ?? null,
            address: details.address ?? partial.address ?? null,
            coordinates: details.coordinates ?? partial.coordinates ?? null,
            imageUrl: details.imageUrl ?? partial.imageUrl ?? null,
        };

        if (input.includeEmailFromWebsite) {
            const enriched = await enrichContactProfile(
                { ...merged, url: partial.url, yelpProfileUrl: partial.url },
                {
                    includeEmailFromWebsite: true,
                    emailMaxContactPages: input.emailMaxContactPages,
                    emailTimeoutSeconds: input.emailTimeoutSeconds,
                    proxyUrl: client.getProxyUrl(),
                    referer: partial.url,
                    log: (msg) => ctx.log.info(msg),
                },
            );
            return { ...merged, ...enriched };
        }

        return merged;
    } catch (error) {
        ctx.log.warning(
            `Search enrich failed for ${partial.url}: ${error instanceof Error ? error.message : String(error)}`,
        );
        return partial;
    }
}

function resolveAccessLocaleBase(locale: string): string {
    if (locale === 'US') return 'https://www.yelp.com';
    const map: Record<string, string> = {
        FR: 'https://www.yelp.fr',
        IT: 'https://www.yelp.it',
        PT: 'https://www.yelp.pt',
        DE: 'https://www.yelp.de',
        IE: 'https://www.yelp.ie',
        BR: 'https://www.yelp.com.br',
        ES: 'https://www.yelp.es',
    };
    return map[locale.toUpperCase()] ?? 'https://www.yelp.com';
}

export async function runBusinessSearch(
    input: ActorInput,
    client: YelpClient,
    ctx: RunContext,
): Promise<void> {
    const tasks = resolveSearchTasks(input);
    if (!tasks.length) {
        ctx.log.warning('Business Search enabled but no queries — skipping');
        return;
    }

    const amount = input.searchMaxResultsPerQuery ?? 10;
    const startPage = input.searchPage ?? 1;
    const maxPages = input.searchMaxPages ?? 1;
    const endPage = startPage + maxPages - 1;
    const locale = input.locale ?? 'US';
    const postFilters = businessFiltersFromInput(input);

    let totalPushed = 0;

    for (const task of tasks) {
        ctx.log.info(`Business Search: "${task.query}" — target ${amount} result(s), pages ${startPage}-${endPage}`);

        if (input.searchEnrichContacts) {
            const batch = await runEnrichedSearchBatch(input, client, ctx, task, {
                amount,
                startPage,
                maxPages,
                locale,
                postFilters,
            });
            totalPushed += batch.pushed;
            ctx.log.info(`Business Search "${task.query}": pushed ${batch.pushed} record(s)`);
            if (batch.spendingLimitReached) {
                ctx.log.info(`Business Search total: ${totalPushed} record(s) pushed (spend limit)`);
                return;
            }
            continue;
        }

        const collected: ParsedSearchBusiness[] = [];
        const seen = new Set<string>();
        let page = startPage;
        let startPosition = 0;

        const sessionKey = input.leadGenSessionKeyPrefix?.trim() || `search_${task.query}`;

        while (collected.length < amount && page <= endPage) {
            const accessLocale = client.getAccessLocale();
            const url = buildTaskSearchUrl(task, input, page, accessLocale);
            ctx.log.info(`Business Search "${task.query}": fetching page ${page}`);

            const html = await client.fetchHtml(url, {
                sessionKey,
                referer: page === startPage ? undefined : buildTaskSearchUrl(task, input, page - 1, accessLocale),
                locale: accessLocale,
            });

            const pageResults = parseBusinessSearchResults(html, task.query, {
                page,
                startPosition,
                locale,
            });

            if (!pageResults.length) {
                ctx.log.info(`No more search results on page ${page}`);
                break;
            }

            for (const result of pageResults) {
                if (!input.searchIncludeSponsored && result.isAd) continue;
                const key = dedupeKey(result);
                if (seen.has(key)) continue;
                seen.add(key);
                collected.push(result);
                if (collected.length >= amount) break;
            }

            if (!hasNextSearchPage(html, page) || collected.length >= amount) break;
            startPosition += pageResults.length;
            page += 1;
        }

        const slice = collected.slice(0, amount);
        let queryPushed = 0;

        for (const partial of slice) {
            const record = toSearchRecord(partial, task.query, locale);
            if (!applyBusinessFilters(record, postFilters, ctx.filterStats)) continue;
            const canContinue = await ctx.pushData(record);
            if (!canContinue) {
                ctx.log.info(`Business Search total: ${totalPushed} record(s) pushed (spend limit)`);
                return;
            }
            totalPushed += 1;
            queryPushed += 1;
        }

        ctx.log.info(`Business Search "${task.query}": pushed ${queryPushed} record(s)`);
    }

    ctx.log.info(`Business Search total: ${totalPushed} record(s) pushed`);
}

interface EnrichedBatchOptions {
    amount: number;
    startPage: number;
    maxPages: number;
    locale: string;
    postFilters: ReturnType<typeof businessFiltersFromInput>;
}

async function runEnrichedSearchBatch(
    input: ActorInput,
    client: YelpClient,
    ctx: RunContext,
    task: SearchTask,
    opts: EnrichedBatchOptions,
): Promise<{ pushed: number; spendingLimitReached: boolean }> {
    const accessLocale = client.getAccessLocale();
    const collected: ParsedSearchBusiness[] = [];
    const seen = new Set<string>();
    let page = opts.startPage;
    let startPosition = 0;

    while (collected.length < opts.amount && page <= opts.startPage + opts.maxPages - 1) {
        const url = buildTaskSearchUrl(task, input, page, accessLocale);
        const html = await client.fetchHtml(url, {
            sessionKey: `search_enrich_${task.query}`,
            locale: accessLocale,
        });
        const pageResults = parseBusinessSearchResults(html, task.query, { page, startPosition, locale: opts.locale });
        if (!pageResults.length) break;
        for (const result of pageResults) {
            const key = dedupeKey(result);
            if (seen.has(key)) continue;
            seen.add(key);
            collected.push(result);
            if (collected.length >= opts.amount) break;
        }
        if (!hasNextSearchPage(html, page) || collected.length >= opts.amount) break;
        startPosition += pageResults.length;
        page += 1;
    }

    let queryPushed = 0;
    // Enrich in parallel (network-bound), then push in order.
    const enrichedResults = await mapWithConcurrency(
        collected.slice(0, opts.amount),
        ENRICH_CONCURRENCY,
        (partial) => enrichViaHttp(partial, input, client, ctx, opts.locale),
    );

    for (const enriched of enrichedResults) {
        const record = toSearchRecord(enriched, task.query, opts.locale);
        if (!applyBusinessFilters(record, opts.postFilters, ctx.filterStats)) continue;
        const canContinue = await ctx.pushData(record);
        if (!canContinue) return { pushed: queryPushed, spendingLimitReached: true };
        queryPushed += 1;
    }

    return { pushed: queryPushed, spendingLimitReached: false };
}
