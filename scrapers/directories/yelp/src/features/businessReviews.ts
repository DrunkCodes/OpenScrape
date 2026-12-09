import { buildBizUrl, resolveAccessLocale } from '../config/locales.js';
import { GRAPHQL_OPERATION_NAMES } from '../config/graphqlOperations.js';
import { parseBusinessReviewFeed, toBusinessReviewRecord } from '../parsers/businessReviews.js';
import { parseBusinessDetails } from '../parsers/businessDetails.js';
import type { ActorInput, RunContext } from '../types.js';
import { applyReviewFilters, reviewFiltersFromInput } from '../utils/filters.js';
import { buildBatchPayload, buildReviewFeedPayload, type ReviewFeedOptions } from '../utils/graphqlClient.js';
import { YelpClient } from '../utils/yelpClient.js';
import { nowIso, parseBizIdFromUrl } from '../utils/parsing.js';
import { REVIEW_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';

interface ReviewTarget {
    url: string;
    encBizId: string | null;
    alias: string | null;
}

function uniqueTargets(targets: ReviewTarget[]): ReviewTarget[] {
    const seen = new Set<string>();
    const result: ReviewTarget[] = [];
    for (const target of targets) {
        const key = target.encBizId ?? target.url;
        if (seen.has(key)) continue;
        seen.add(key);
        result.push(target);
    }
    return result;
}

function collectTargets(input: ActorInput, locale: string): ReviewTarget[] {
    const targets: ReviewTarget[] = [];

    for (const encBizId of input.reviewsEncBizIds ?? []) {
        const trimmed = encBizId.trim();
        if (!trimmed) continue;
        targets.push({ url: buildBizUrl(trimmed, locale), encBizId: trimmed, alias: null });
    }

    for (const rawUrl of input.reviewsBusinessUrls ?? []) {
        const url = buildBizUrl(rawUrl, locale);
        targets.push({ url, encBizId: null, alias: parseBizIdFromUrl(url) });
    }

    return uniqueTargets(targets);
}

function reviewGraphQLOptionsFromInput(input: ActorInput, reviewsPerPage: number, guv: string): ReviewFeedOptions {
    const ratings = input.reviewsFilterByRating?.length
        ? [...input.reviewsFilterByRating].sort((a, b) => b - a)
        : [5, 4, 3, 2, 1];

    return {
        reviewsPerPage,
        sortBy: input.reviewsSortBy ?? 'DATE_DESC',
        languageCode: input.reviewsLanguage ?? 'en',
        ratings,
        minConfidenceLevel: input.reviewsMinConfidence ?? 'HIGH_CONFIDENCE',
        guv,
    };
}

function sessionKeyForReviews(target: ReviewTarget): string {
    return `reviews_${target.encBizId ?? target.alias ?? target.url}`;
}

async function processTarget(
    input: ActorInput,
    client: YelpClient,
    ctx: RunContext,
    target: ReviewTarget,
): Promise<void> {
    const locale = client.locale;
    const filters = reviewFiltersFromInput(input);
    const maxPerBusiness = input.reviewsMaxPerBusiness ?? 10;
    const includeContact = input.reviewsIncludeBusinessContact !== false;
    const sessionKey = sessionKeyForReviews(target);

    ctx.log.info(`Business Reviews: ${target.url}`);

    // 1) Load the business page to resolve its identifier and prime the session.
    let encBizId = target.encBizId;
    let contact: { name: string | null; phone: string | null; website: string | null; rating: number | null; bizId: string | null } | null = null;

    try {
        const html = await client.fetchHtml(target.url, { sessionKey, referer: `${accessBase(client)}/` });
        const resolvedEnc = YelpClient.extractEncBizId(html);
        if (resolvedEnc) encBizId = resolvedEnc;

        if (includeContact) {
            const details = parseBusinessDetails(null, { html, url: target.url });
            if (details) {
                contact = {
                    name: details.name ?? null,
                    phone: details.phone ?? null,
                    website: details.website ?? null,
                    rating: details.rating ?? null,
                    bizId: details.bizId ?? target.alias ?? parseBizIdFromUrl(target.url),
                };
            }
        }
    } catch (error) {
        ctx.log.warning(`Failed to load biz page for reviews: ${error instanceof Error ? error.message : String(error)}`);
    }

    if (!encBizId) {
        ctx.log.warning(`Could not resolve encBizId for reviews: ${target.url}`);
        return;
    }

    const guv = client.getGuv();
    const reviewsPerPage = Math.min(10, maxPerBusiness);
    const gqlOptions = reviewGraphQLOptionsFromInput(input, reviewsPerPage, guv);

    let savedCount = 0;
    let after: string | undefined;
    let pageNumber = 0;
    const maxPages = Math.ceil(maxPerBusiness / reviewsPerPage) + 5;

    while (savedCount < maxPerBusiness && pageNumber < maxPages) {
        pageNumber += 1;

        let feed;
        try {
            const payload = buildBatchPayload([buildReviewFeedPayload(encBizId, { ...gqlOptions, after })]);
            const response = await client.fetchGraphQLBatch(payload, {
                operationName: GRAPHQL_OPERATION_NAMES.GetBusinessReviewFeed,
                referer: target.url,
                locale: client.getAccessLocale(),
                sessionKey,
            });
            feed = parseBusinessReviewFeed(response, target.url);
        } catch (error) {
            ctx.log.warning(`Review feed failed for ${target.url}: ${error instanceof Error ? error.message : String(error)}`);
            break;
        }

        if (!feed.reviews.length) {
            if (pageNumber === 1) ctx.log.warning(`No reviews returned for ${target.url}`);
            break;
        }

        ctx.log.info(`Business Reviews: page ${pageNumber}, ${feed.reviews.length} review(s) for ${encBizId}`);

        for (const parsed of feed.reviews) {
            if (savedCount >= maxPerBusiness) break;

            const record = toBusinessReviewRecord(parsed, locale, nowIso(), {
                businessName: contact?.name ?? parsed.businessName,
                businessPhone: contact?.phone ?? null,
                businessWebsite: contact?.website ?? null,
                businessRating: contact?.rating ?? null,
            });

            if (contact?.bizId && !record.bizId) record.bizId = contact.bizId;

            if (!applyReviewFilters(record, filters, ctx.filterStats)) continue;

            const canContinue = await ctx.pushData(record);
            if (!canContinue) return;
            savedCount += 1;
        }

        if (savedCount >= maxPerBusiness) break;
        if (!feed.pageInfo.hasNextPage || !feed.pageInfo.endCursor) break;
        after = feed.pageInfo.endCursor;
    }

    ctx.log.info(`Business Reviews: saved ${savedCount} review(s) for ${target.url}`);
}

function accessBase(client: YelpClient): string {
    return resolveAccessLocale(client.getAccessLocale()).baseUrl;
}

export async function runBusinessReviews(
    input: ActorInput,
    client: YelpClient,
    ctx: RunContext,
): Promise<void> {
    const targets = collectTargets(input, client.locale);

    if (!targets.length) {
        ctx.log.warning('Business Reviews enabled but no valid targets — skipping');
        return;
    }

    ctx.log.info(`Business Reviews: ${targets.length} target(s)`);

    await mapWithConcurrency(targets, REVIEW_CONCURRENCY, async (target) => {
        try {
            await processTarget(input, client, ctx, target);
        } catch (error) {
            ctx.log.warning(`Business Reviews failed for ${target.url}: ${error instanceof Error ? error.message : String(error)}`);
        }
    });

    ctx.log.info(`Business Reviews: finished ${targets.length} target(s)`);
}
