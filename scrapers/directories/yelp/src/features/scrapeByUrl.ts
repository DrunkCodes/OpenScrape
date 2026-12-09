import { runBusinessDetails } from './businessDetails.js';
import { runBusinessPhotos } from './businessPhotos.js';
import { runBusinessReviews } from './businessReviews.js';
import { runBusinessSearch } from './businessSearch.js';
import {
    appendListPageToUrl,
    detectYelpPageTypeFromUrl,
    extractCategoryNameFromUrl,
    normalizeScrapeTargetUrl,
    parseEventsFromHtml,
    parseScrapeByUrl,
    resolveScrapePageType,
    type ParsedSearchBusiness,
    type YelpPageType,
} from '../parsers/urlScraper.js';
import {
    appendSearchPageToUrl,
    extractContactFromBizHtml,
    hasNextSearchPage,
    parseBusinessSearchResults,
} from '../parsers/businessSearch.js';
import { parseCategoryBrowseResults } from '../parsers/categoryBrowse.js';
import type {
    ActorInput,
    CategoryBrowseRecord,
    DatasetRecord,
    RunContext,
    ScrapeByUrlRecord,
} from '../types.js';
import { applyBusinessFilters, businessFiltersFromInput } from '../utils/filters.js';
import type { YelpClient } from '../utils/yelpClient.js';
import { enrichContactProfile } from '../utils/contactEnrichment.js';
import { nowIso, normalizePhoneE164 } from '../utils/parsing.js';
import { buildBusinessProfileCore } from '../utils/profileNormalizer.js';
import { URL_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';

function warmEntrySessionKey(prefix: string, url: string): string {
    return `${prefix}_${url.replace(/^https?:\/\//, '').replace(/[^a-zA-Z0-9]+/g, '_').slice(0, 72)}`;
}

type FeatureRunner = (input: ActorInput, client: YelpClient, ctx: RunContext) => Promise<void>;

/** Strip feature-section filters when scrapeInheritFeatureFilters is false. */
function effectiveInputForScrape(input: ActorInput, pageType: YelpPageType): ActorInput {
    if (input.scrapeInheritFeatureFilters !== false) {
        return input;
    }

    switch (pageType) {
        case 'search':
            return {
                ...input,
                searchSort: 'recommended',
                searchCategory: '',
                searchPrice: '',
                searchOpenNow: false,
                searchOpenAt: '',
                searchOpenOn: '',
                searchAttributes: [],
                searchDistance: 0,
                searchRating: 0,
                searchEnrichContacts: false,
                searchIncludeSponsored: true,
            };
        case 'category':
            return {
                ...input,
                categorySort: 'recommended',
                categoryPrice: '',
                categoryOpenNow: false,
                categoryAttributes: [],
                categoryDistance: 0,
                categoryRating: 0,
                categoryEnrichContacts: false,
            };
        case 'reviews':
            return {
                ...input,
                reviewsSortBy: 'DATE_DESC',
                reviewsFilterByRating: [5, 4, 3, 2, 1],
                reviewsLanguage: 'en',
                reviewsMinConfidence: 'HIGH_CONFIDENCE',
                reviewsIncludeBusinessContact: true,
                reviewsDateFrom: '',
                reviewsDateTo: '',
                reviewsMinWordCount: 0,
                reviewsKeywordsInclude: [],
                reviewsKeywordsExclude: [],
                reviewsEliteOnly: false,
                reviewsWithPhotosOnly: false,
                reviewsWithTextOnly: true,
                reviewsMinRating: 0,
                reviewsMaxRating: 5,
            };
        case 'photos':
            return {
                ...input,
                photosSortBy: 'newest',
                photosDateFrom: '',
                photosDateTo: '',
                photosCategory: '',
                photosWithCaptionOnly: false,
                photosIncludeUserInfo: false,
                photosIncludeBusinessContact: true,
            };
        case 'events':
            return {
                ...input,
                eventsDateFrom: '',
                eventsDateTo: '',
                eventsFreeOnly: false,
                eventsCategory: '',
                eventsSortBy: 'date',
                eventsKeywordsInclude: [],
            };
        case 'business':
            return {
                ...input,
                includeHours: true,
                includeAmenities: true,
                includePhotos: false,
                includeMenu: false,
                includeRatingDistribution: true,
                includeSocialLinks: true,
                includeServiceArea: false,
                includePaymentMethods: false,
            };
        default:
            return input;
    }
}

async function collectFeatureRecords(
    runner: FeatureRunner,
    input: ActorInput,
    client: YelpClient,
    parentCtx: RunContext,
): Promise<DatasetRecord[]> {
    const records: DatasetRecord[] = [];
    const collectorCtx: RunContext = {
        ...parentCtx,
        pushData: async (record) => {
            records.push(record);
            return true;
        },
    };
    await runner(input, client, collectorCtx);
    return records;
}

function toScrapeRecord(
    sourceUrl: string,
    pageType: YelpPageType,
    data: Record<string, unknown>,
    locale: string,
): ScrapeByUrlRecord {
    return {
        featureType: 'scrape_by_url',
        sourceUrl,
        detectedPageType: pageType,
        data,
        url: sourceUrl,
        locale,
        scrapedAt: nowIso(),
    };
}

async function scrapeSearchUrl(
    sourceUrl: string,
    input: ActorInput,
    client: YelpClient,
    ctx: RunContext,
    effective: ActorInput,
): Promise<Record<string, unknown>> {
    const records = await collectFeatureRecords(
        runBusinessSearch,
        {
            ...effective,
            searchUrls: [sourceUrl],
            searchQueries: [],
            searchMaxPages: input.scrapeMaxPages ?? 1,
            searchMaxResultsPerQuery: input.maxItems ?? 10,
        },
        client,
        ctx,
    );

    return {
        pageType: 'search',
        items: records,
        itemCount: records.length,
    };
}

async function scrapeBusinessUrl(
    sourceUrl: string,
    input: ActorInput,
    client: YelpClient,
    ctx: RunContext,
    effective: ActorInput,
    pageType: 'business' | 'reviews' | 'photos',
): Promise<Record<string, unknown>> {
    const targetUrl = normalizeScrapeTargetUrl(sourceUrl, pageType, input.locale);

    if (pageType === 'reviews') {
        const records = await collectFeatureRecords(
            runBusinessReviews,
            {
                ...effective,
                reviewsBusinessUrls: [targetUrl],
                reviewsMaxPerBusiness: input.reviewsMaxPerBusiness ?? input.maxItems ?? 10,
            },
            client,
            ctx,
        );
        return { pageType: 'reviews', items: records, itemCount: records.length };
    }

    if (pageType === 'photos') {
        const records = await collectFeatureRecords(
            runBusinessPhotos,
            {
                ...effective,
                photosBusinessUrls: [targetUrl],
                photosMaxPerBusiness: input.photosMaxPerBusiness ?? input.maxItems ?? 20,
            },
            client,
            ctx,
        );
        return { pageType: 'photos', items: records, itemCount: records.length };
    }

    const records = await collectFeatureRecords(
        runBusinessDetails,
        {
            ...effective,
            businessUrls: [targetUrl],
        },
        client,
        ctx,
    );

    return {
        pageType: 'business',
        profile: records[0] ?? null,
        itemCount: records.length,
    };
}

async function enrichCategoryPartial(
    partial: ParsedSearchBusiness,
    client: YelpClient,
    input: ActorInput,
    ctx: RunContext,
): Promise<ParsedSearchBusiness> {
    if (!input.categoryEnrichContacts || !partial.url) {
        return partial;
    }

    try {
        const html = await client.fetchHtml(partial.url, { locale: input.locale });
        const extracted = extractContactFromBizHtml(html);
        const merged: ParsedSearchBusiness = {
            ...partial,
            ...extracted,
            name: partial.name || extracted.name,
            phone: partial.phone ?? extracted.phone ?? null,
            website: partial.website ?? extracted.website ?? null,
            phoneE164:
                partial.phoneE164 ??
                normalizePhoneE164(partial.phone ?? extracted.phone ?? null),
        };

        if (input.includeEmailFromWebsite) {
            const enriched = await enrichContactProfile(merged, {
                includeEmailFromWebsite: true,
                emailMaxContactPages: input.emailMaxContactPages,
                emailTimeoutSeconds: input.emailTimeoutSeconds,
                referer: partial.url,
                log: (msg) => ctx.log.info(msg),
            });
            return { ...merged, ...enriched };
        }

        return merged;
    } catch (error) {
        ctx.log.warning(
            `Category contact enrichment failed for ${partial.url}: ${error instanceof Error ? error.message : String(error)}`,
        );
        return partial;
    }
}

function toCategoryBrowseRecord(
    partial: ParsedSearchBusiness,
    category: string,
    categoryUrl: string,
    locale: string,
    page: number,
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
        page,
    };
}

function passesEventFilters(
    event: ReturnType<typeof parseEventsFromHtml>[number],
    input: ActorInput,
): boolean {
    if (input.eventsFreeOnly && event.isFree === false) return false;

    if (input.eventsCategory?.trim()) {
        const needle = input.eventsCategory.trim().toLowerCase();
        if (!event.category?.toLowerCase().includes(needle)) return false;
    }

    const keywords = input.eventsKeywordsInclude ?? [];
    if (keywords.length) {
        const haystack = `${event.title} ${event.description ?? ''}`.toLowerCase();
        if (!keywords.some((keyword) => haystack.includes(keyword.trim().toLowerCase()))) {
            return false;
        }
    }

    if (input.eventsDateFrom && event.date) {
        if (event.date < input.eventsDateFrom) return false;
    }
    if (input.eventsDateTo && event.date) {
        if (event.date > input.eventsDateTo) return false;
    }

    return true;
}

async function scrapeCategoryUrl(
    sourceUrl: string,
    input: ActorInput,
    client: YelpClient,
    ctx: RunContext,
    effective: ActorInput,
): Promise<Record<string, unknown>> {
    const locale = input.locale ?? 'US';
    const maxPages = input.scrapeMaxPages ?? 1;
    const maxItems = input.categoryMaxBusinesses ?? input.maxItems ?? 50;
    const postFilters = businessFiltersFromInput(effective);
    const category = extractCategoryNameFromUrl(sourceUrl);
    const sessionKey = warmEntrySessionKey('scrape_category', sourceUrl);

    ctx.log.info(
        `Scrape By URL (category): "${category}" — target ${maxItems} business(es), up to ${maxPages} page(s)`,
    );

    const items: CategoryBrowseRecord[] = [];
    const seen = new Set<string>();
    let page = 1;
    let startPosition = 0;

    while (items.length < maxItems && page <= maxPages) {
        const pageUrl = appendSearchPageToUrl(sourceUrl, page);

        ctx.log.info(`Scrape By URL (category): fetching page ${page}`);
        const html = await client.fetchHtml(pageUrl, {
            sessionKey,
            referer: page > 1 ? appendSearchPageToUrl(sourceUrl, page - 1) : undefined,
        });

        const categoryParsed = parseCategoryBrowseResults(html, sourceUrl);
        const pageResults =
            categoryParsed.length > 0
                ? categoryParsed.map((partial, index) => ({
                      ...partial,
                      position: startPosition + index + 1,
                      page,
                  }))
                : parseBusinessSearchResults(html, sourceUrl, {
                      page,
                      startPosition,
                      locale,
                  });

        if (!pageResults.length) {
            ctx.log.info(`No category results on page ${page}`);
            break;
        }

        for (const partial of pageResults) {
            if (items.length >= maxItems) break;

            const key = partial.encBizId ?? partial.bizId ?? partial.url ?? '';
            if (key && seen.has(key)) continue;
            if (key) seen.add(key);

            const enriched = await enrichCategoryPartial(
                partial as ParsedSearchBusiness,
                client,
                effective,
                ctx,
            );
            const record = toCategoryBrowseRecord(enriched, category, sourceUrl, locale, page);

            if (!applyBusinessFilters(record, postFilters, ctx.filterStats)) {
                continue;
            }

            items.push(record);
        }

        if (!hasNextSearchPage(html, page) || items.length >= maxItems) break;

        startPosition += pageResults.length;
        page += 1;
    }

    return {
        pageType: 'category',
        category,
        categoryUrl: sourceUrl,
        items,
        itemCount: items.length,
        pageCount: page,
    };
}

async function scrapeEventsUrl(
    sourceUrl: string,
    input: ActorInput,
    client: YelpClient,
    ctx: RunContext,
    effective: ActorInput,
): Promise<Record<string, unknown>> {
    const maxPages = input.scrapeMaxPages ?? 1;
    const maxItems = input.eventsMaxItems ?? input.maxItems ?? 20;
    const sessionKey = warmEntrySessionKey('scrape_events', sourceUrl);

    ctx.log.info(`Scrape By URL (events): target ${maxItems} event(s), up to ${maxPages} page(s)`);

    const items: ReturnType<typeof parseEventsFromHtml> = [];
    const seen = new Set<string>();

    for (let page = 1; page <= maxPages && items.length < maxItems; page += 1) {
        const pageUrl = appendListPageToUrl(sourceUrl, page);
        ctx.log.info(`Scrape By URL (events): fetching page ${page}`);

        const html = await client.fetchHtml(pageUrl, {
            sessionKey,
            referer: page > 1 ? appendListPageToUrl(sourceUrl, page - 1) : undefined,
        });

        const pageEvents = parseEventsFromHtml(html, pageUrl);
        if (!pageEvents.length) {
            ctx.log.info(`No events on page ${page}`);
            break;
        }

        for (const event of pageEvents) {
            if (items.length >= maxItems) break;
            const key = event.eventId ?? event.url;
            if (seen.has(key)) continue;
            if (!passesEventFilters(event, effective)) continue;

            seen.add(key);
            items.push(event);
        }

        if (pageEvents.length < 10) break;
    }

    return {
        pageType: 'events',
        items,
        itemCount: items.length,
    };
}

async function scrapeUnknownUrl(
    sourceUrl: string,
    html: string,
    locale: string,
): Promise<Record<string, unknown>> {
    const parsed = parseScrapeByUrl(sourceUrl, html, 'unknown');
    return {
        pageType: 'unknown',
        parsed,
        message: 'Could not detect Yelp page type from URL or HTML',
        locale,
    };
}

async function scrapeSingleUrl(
    sourceUrl: string,
    input: ActorInput,
    client: YelpClient,
    ctx: RunContext,
): Promise<boolean> {
    const locale = input.locale ?? 'US';
    const extractType = input.scrapeExtractType ?? 'auto';
    const sessionKey = warmEntrySessionKey('scrape_url', sourceUrl);
    const urlTypeHint = detectYelpPageTypeFromUrl(sourceUrl);

    let html: string | undefined;
    let pageType: YelpPageType;

    if (extractType !== 'auto') {
        pageType = extractType;
    } else if (urlTypeHint) {
        pageType = urlTypeHint;
        ctx.log.info(`Scrape By URL: detected "${pageType}" from URL`);
    } else {
        ctx.log.info(`Scrape By URL: fetch ${sourceUrl} for auto-detect`);
        html = await client.fetchHtml(sourceUrl, { sessionKey });
        pageType = resolveScrapePageType(sourceUrl, extractType, html);
    }

    const effective = effectiveInputForScrape(input, pageType);
    const targetUrl = normalizeScrapeTargetUrl(sourceUrl, pageType, locale);

    ctx.log.info(`Scrape By URL: ${sourceUrl} → resolved "${pageType}"`);

    let data: Record<string, unknown>;

    switch (pageType) {
        case 'search':
            data = await scrapeSearchUrl(targetUrl, input, client, ctx, effective);
            break;
        case 'business':
            data = await scrapeBusinessUrl(targetUrl, input, client, ctx, effective, 'business');
            break;
        case 'reviews':
            data = await scrapeBusinessUrl(targetUrl, input, client, ctx, effective, 'reviews');
            break;
        case 'photos':
            data = await scrapeBusinessUrl(targetUrl, input, client, ctx, effective, 'photos');
            break;
        case 'category':
            data = await scrapeCategoryUrl(targetUrl, input, client, ctx, effective);
            break;
        case 'events':
            data = await scrapeEventsUrl(targetUrl, input, client, ctx, effective);
            break;
        default: {
            const fallbackHtml = html ?? (await client.fetchHtml(sourceUrl, { sessionKey }));
            data = await scrapeUnknownUrl(sourceUrl, fallbackHtml, locale);
            break;
        }
    }

    return ctx.pushData(toScrapeRecord(sourceUrl, pageType, data, locale));
}

export async function runScrapeByUrl(
    input: ActorInput,
    client: YelpClient,
    ctx: RunContext,
): Promise<void> {
    const urls = input.scrapeUrls ?? [];
    if (!urls.length) {
        ctx.log.warning('Scrape By URL enabled but scrapeUrls is empty — skipping');
        return;
    }

    ctx.log.info(`Scrape By URL: ${urls.length} URL(s), extract=${input.scrapeExtractType ?? 'auto'}`);

    let stopped = false;
    await mapWithConcurrency(urls, URL_CONCURRENCY, async (sourceUrl) => {
        if (stopped) return;
        try {
            const canContinue = await scrapeSingleUrl(sourceUrl.trim(), input, client, ctx);
            if (!canContinue) stopped = true;
        } catch (error) {
            ctx.log.warning(`Scrape By URL failed for ${sourceUrl}: ${error instanceof Error ? error.message : String(error)}`);
        }
    });

    ctx.log.info(`Scrape By URL: finished ${urls.length} URL(s)`);
}
