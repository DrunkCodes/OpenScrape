/** Review collection for explicit business URLs. */
import type { TripadvisorClient } from '../clients/tripadvisorClient.js';
import { ENRICH_CONCURRENCY, FETCH_PROFILES, REVIEWS_PAGE_SIZE } from '../config/constants.js';
import {
    parseFoodEstablishment,
    parseHotel,
    parseLodgingBusiness,
    parseLocalBusiness,
    parseReviews,
} from '../parsers/html.js';
import type { NormalizedInput, ReviewRecord, RunLogger } from '../types.js';
import { LogMessages } from '../utils/actorLog.js';
import { mapWithConcurrencyStreaming } from '../utils/concurrency.js';
import { pageTitle } from '../utils/placeLoader.js';
import type { ScanState } from '../utils/scanState.js';

/** Move the review page offset within a business URL. */
function withReviewOffset(url: string, offset: number): string {
    try {
        const parsed = new URL(url);
        let path = parsed.pathname.replace(/-or\d+/g, '');
        if (offset > 0) path = path.replace(/(-Reviews)/, `$1-or${offset}`);
        parsed.pathname = path;
        parsed.search = '';
        parsed.hash = '';
        return parsed.toString();
    } catch {
        return url;
    }
}

function businessNameFrom(html: string): string | null {
    const entity =
        parseFoodEstablishment(html) ?? parseHotel(html) ?? parseLodgingBusiness(html) ?? parseLocalBusiness(html);
    return entity?.name ?? pageTitle(html);
}

/** Collect the reviews of a single business, page by page. */
async function collectReviewsFor(
    url: string,
    input: NormalizedInput,
    client: TripadvisorClient,
    log: RunLogger,
    state: ScanState,
): Promise<number> {
    let collected = 0;
    const maxPages = Math.ceil(input.maxReviewsPerPlace / REVIEWS_PAGE_SIZE);
    const seen = new Set<string>();
    let businessName: string | null = null;
    let forPlace = 0;

    for (let page = 0; page < maxPages; page += 1) {
        if (!state.canContinue(input.maxItems) || forPlace >= input.maxReviewsPerPlace || state.timeExpired) break;

        const pageUrl = withReviewOffset(url, page * REVIEWS_PAGE_SIZE);
        let body: string;
        try {
            body = (await client.fetchHtml(pageUrl, FETCH_PROFILES.reviewPage)).body;
        } catch {
            break;
        }

        if (businessName === null) businessName = businessNameFrom(body);
        const reviews = parseReviews(body);
        if (!reviews.length) break;

        for (const review of reviews) {
            if (!state.canContinue(input.maxItems) || forPlace >= input.maxReviewsPerPlace) break;
            const key = `${review.author ?? ''}|${review.date ?? ''}|${review.title ?? ''}`;
            if (seen.has(key)) continue;
            seen.add(key);

            const record: ReviewRecord = {
                featureType: 'review',
                businessName,
                businessUrl: url,
                author: review.author,
                authorLocation: review.authorLocation,
                authorContributions: review.authorContributions,
                rating: review.rating,
                title: review.title,
                text: review.text,
                date: review.date,
                tripType: review.tripType,
                helpfulVotes: review.helpfulVotes,
                sourceUrl: url,
                scrapedAt: new Date().toISOString(),
            };

            await state.push(record);
            forPlace += 1;
            collected += 1;
        }

        if (reviews.length < REVIEWS_PAGE_SIZE) break;
    }

    if (forPlace > 0) log.info(LogMessages.reviewsLoaded(businessName ?? 'this business', forPlace));
    else log.info(LogMessages.reviewsEmpty(businessName ?? 'this business'));

    return collected;
}

export async function runReviews(
    input: NormalizedInput,
    client: TripadvisorClient,
    log: RunLogger,
    state: ScanState,
): Promise<number> {
    let collected = 0;

    await mapWithConcurrencyStreaming(
        input.reviewUrls,
        ENRICH_CONCURRENCY,
        (url) => collectReviewsFor(url, input, client, log, state),
        (count) => {
            collected += count;
        },
        () => state.canContinue(input.maxItems) && !state.timeExpired,
    );

    return collected;
}
