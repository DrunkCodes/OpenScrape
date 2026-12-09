import {
    appendYelpFiltersToUrl,
    buildYelpCategoryUrlFromName,
    buildYelpSearchUrl,
    categoryFiltersFromInput,
} from '../config/yelpSearchFilters.js';
import {
    hasNextSearchPage,
    parseCategoryBrowseResults,
    parseCategoryNameFromHtml,
    parseCategoryNameFromUrl,
    parseSubcategoryUrls,
    type ParsedSearchBusiness,
} from '../parsers/categoryBrowse.js';
import { parseBusinessDetails } from '../parsers/businessDetails.js';
import type { ActorInput, CategoryBrowseRecord, RunContext } from '../types.js';
import type { YelpClient } from '../utils/yelpClient.js';
import { applyBusinessFilters, businessFiltersFromInput } from '../utils/filters.js';
import { enrichContactProfile } from '../utils/contactEnrichment.js';
import { buildBusinessProfileCore } from '../utils/profileNormalizer.js';
import { nowIso } from '../utils/parsing.js';
import { ENRICH_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';

interface CategoryTask {
    category: string;
    baseUrl: string;
}

const MAX_PAGES = 24;

function normalizeCategoryBaseUrl(url: string): string {
    try {
        const parsed = new URL(url);
        parsed.searchParams.delete('start');
        return parsed.toString();
    } catch {
        return url.replace(/([?&])start=\d+(&|$)/, '$1').replace(/[?&]$/, '');
    }
}

function resolveCategoryTasks(input: ActorInput): CategoryTask[] {
    const tasks: CategoryTask[] = [];
    const filters = categoryFiltersFromInput(input);
    const location = input.categoryLocation ?? '';

    for (const url of input.categoryUrls ?? []) {
        tasks.push({
            category: parseCategoryNameFromUrl(url) ?? url,
            baseUrl: appendYelpFiltersToUrl(normalizeCategoryBaseUrl(url), filters),
        });
    }

    for (const name of input.categoryNames ?? []) {
        tasks.push({
            category: name,
            baseUrl: buildYelpCategoryUrlFromName(name, location, input.locale, filters),
        });
    }

    return tasks;
}

function buildTaskCategoryUrl(baseUrl: string, input: ActorInput, page: number): string {
    return appendYelpFiltersToUrl(baseUrl, { ...categoryFiltersFromInput(input), page });
}

function buildSearchFallbackUrl(task: CategoryTask, input: ActorInput, page: number): string {
    return buildYelpSearchUrl({
        keyword: task.category,
        location: input.categoryLocation ?? '',
        locale: input.locale,
        filters: { ...categoryFiltersFromInput(input), page },
    });
}

function dedupeKey(item: ParsedSearchBusiness): string {
    return item.encBizId ?? item.bizId ?? item.url ?? '';
}

function categorySessionKey(task: CategoryTask): string {
    return `category_${normalizeCategoryBaseUrl(task.baseUrl)
        .replace(/^https?:\/\//, '')
        .replace(/[^a-zA-Z0-9]+/g, '_')
        .slice(0, 72)}`;
}

/** Fetch a category page; fall back to the search-style URL when /c/ is empty. */
async function fetchCategoryPage(
    task: CategoryTask,
    input: ActorInput,
    client: YelpClient,
    ctx: RunContext,
    page: number,
): Promise<{ html: string; url: string }> {
    const primaryUrl = buildTaskCategoryUrl(task.baseUrl, input, page);
    const sessionKey = categorySessionKey(task);

    try {
        const html = await client.fetchHtml(primaryUrl, { sessionKey });
        const results = parseCategoryBrowseResults(html, primaryUrl, { page, locale: input.locale ?? 'US' });
        if (results.length) return { html, url: primaryUrl };
    } catch (error) {
        ctx.log.warning(`Category fetch failed (${primaryUrl}): ${error instanceof Error ? error.message : String(error)}`);
    }

    // Fallback: search-style URL
    const searchUrl = buildSearchFallbackUrl(task, input, page);
    ctx.log.info(`Category "${task.category}": using search results for page ${page}`);
    const html = await client.fetchHtml(searchUrl, { sessionKey: `${sessionKey}_search` });
    return { html, url: searchUrl };
}

async function enrichCategoryContact(
    partial: ParsedSearchBusiness,
    client: YelpClient,
    input: ActorInput,
    ctx: RunContext,
): Promise<ParsedSearchBusiness> {
    if (!partial.url) return partial;
    try {
        const html = await client.fetchHtml(partial.url, {
            sessionKey: `category_biz_${partial.bizId ?? partial.url}`,
        });
        const details = parseBusinessDetails(null, { html, url: partial.url });
        if (!details) return partial;

        const merged: ParsedSearchBusiness = {
            ...partial,
            name: partial.name || details.name || '',
            encBizId: partial.encBizId ?? details.encBizId ?? null,
            phone: details.phone ?? partial.phone ?? null,
            phoneE164: details.phoneE164 ?? partial.phoneE164 ?? null,
            website: details.website ?? partial.website ?? null,
            rating: details.rating ?? partial.rating ?? null,
            reviewCount: details.reviewCount ?? partial.reviewCount ?? null,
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
        ctx.log.warning(`Category enrich failed for ${partial.url}: ${error instanceof Error ? error.message : String(error)}`);
        return partial;
    }
}

function toCategoryRecord(
    partial: ParsedSearchBusiness,
    category: string,
    categoryUrl: string,
    locale: string,
): CategoryBrowseRecord {
    const core = buildBusinessProfileCore(partial);
    return {
        ...core,
        featureType: 'category_browse',
        locale,
        scrapedAt: nowIso(),
        url: core.url,
        category,
        categoryUrl,
        position: partial.position,
        page: partial.page,
    };
}

async function browseCategoryTask(
    task: CategoryTask,
    input: ActorInput,
    client: YelpClient,
    ctx: RunContext,
    postFilters: ReturnType<typeof businessFiltersFromInput>,
    includeSubcategories: boolean,
): Promise<{ pushed: number; subcategoryTasks: CategoryTask[]; spendingLimitReached: boolean }> {
    const amount = input.categoryMaxBusinesses ?? 50;
    const locale = input.locale ?? 'US';

    ctx.log.info(`Category Browse: "${task.category}" — target ${amount} business(es)`);

    const collected: ParsedSearchBusiness[] = [];
    const seen = new Set<string>();
    let page = 1;
    let startPosition = 0;
    let resolvedCategory = task.category;
    let activeCategoryUrl = task.baseUrl;
    const subcategoryTasks: CategoryTask[] = [];

    while (collected.length < amount && page <= MAX_PAGES) {
        const { html, url } = await fetchCategoryPage(task, input, client, ctx, page);
        activeCategoryUrl = url;

        if (page === 1) {
            resolvedCategory = parseCategoryNameFromHtml(html, url);
            if (includeSubcategories) {
                for (const subUrl of parseSubcategoryUrls(html, task.baseUrl, locale)) {
                    subcategoryTasks.push({
                        category: parseCategoryNameFromUrl(subUrl) ?? subUrl,
                        baseUrl: appendYelpFiltersToUrl(subUrl, categoryFiltersFromInput(input)),
                    });
                }
            }
        }

        const pageResults = parseCategoryBrowseResults(html, url, { page, startPosition, locale });
        if (!pageResults.length) {
            ctx.log.info(`No more category results on page ${page}`);
            break;
        }

        for (const result of pageResults) {
            if (input.filterExcludeAds && result.isAd) continue;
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
    let pushed = 0;

    // Enrich contacts in parallel (network-bound), then push in order.
    const enrichedSlice = input.categoryEnrichContacts
        ? await mapWithConcurrency(slice, ENRICH_CONCURRENCY, (partial) =>
              enrichCategoryContact(partial, client, input, ctx),
          )
        : slice;

    for (const enriched of enrichedSlice) {
        const record = toCategoryRecord(enriched, resolvedCategory, activeCategoryUrl, locale);
        if (!applyBusinessFilters(record, postFilters, ctx.filterStats)) continue;

        const canContinue = await ctx.pushData(record);
        if (!canContinue) {
            ctx.log.info(`Category Browse "${task.category}": pushed ${pushed} record(s) (spend limit)`);
            return { pushed, subcategoryTasks: [], spendingLimitReached: true };
        }
        pushed += 1;
    }

    ctx.log.info(`Category Browse "${task.category}": pushed ${pushed} record(s)`);
    return { pushed, subcategoryTasks, spendingLimitReached: false };
}

export async function runCategoryBrowse(
    input: ActorInput,
    client: YelpClient,
    ctx: RunContext,
): Promise<void> {
    const tasks = resolveCategoryTasks(input);
    if (!tasks.length) {
        ctx.log.warning('Category Browse enabled but no categoryUrls/categoryNames — skipping');
        return;
    }

    const postFilters = businessFiltersFromInput(input);
    const includeSubcategories = input.categoryIncludeSubcategories !== false;
    const taskQueue: CategoryTask[] = [...tasks];
    const seenBaseUrls = new Set(tasks.map((task) => task.baseUrl));
    let totalPushed = 0;

    while (taskQueue.length > 0) {
        const task = taskQueue.shift()!;
        const { pushed, subcategoryTasks, spendingLimitReached } = await browseCategoryTask(
            task,
            input,
            client,
            ctx,
            postFilters,
            includeSubcategories,
        );
        totalPushed += pushed;
        if (spendingLimitReached) break;

        for (const subTask of subcategoryTasks) {
            if (seenBaseUrls.has(subTask.baseUrl)) continue;
            seenBaseUrls.add(subTask.baseUrl);
            taskQueue.push(subTask);
        }
    }

    ctx.log.info(`Category Browse total: ${totalPushed} record(s) pushed`);
}
