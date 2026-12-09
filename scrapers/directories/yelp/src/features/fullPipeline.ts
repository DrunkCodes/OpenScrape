import { runBusinessDetails } from './businessDetails.js';
import { runBusinessReviews } from './businessReviews.js';
import { runBusinessSearch } from './businessSearch.js';
import { buildBizUrl } from '../config/locales.js';
import type { ActorInput, BusinessSearchRecord, RunContext } from '../types.js';
import type { YelpClient } from '../utils/yelpClient.js';
import { parseBizIdFromUrl } from '../utils/parsing.js';
import { PIPELINE_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';

function resolvePipelineTarget(
    business: BusinessSearchRecord,
    locale: string,
): { businessUrls: string[]; businessAliases: string[]; encBizIds: string[] } {
    const slug = business.bizId?.trim();
    if (slug) {
        return { businessUrls: [buildBizUrl(slug, locale)], businessAliases: [slug], encBizIds: [] };
    }
    const url = business.url?.trim();
    const alias = url ? parseBizIdFromUrl(url) : null;
    return {
        businessUrls: url ? [url] : [],
        businessAliases: alias ? [alias] : [],
        encBizIds: business.encBizId ? [business.encBizId] : [],
    };
}

export async function runFullPipeline(
    input: ActorInput,
    client: YelpClient,
    ctx: RunContext,
): Promise<void> {
    const queries = input.pipelineQueries ?? [];
    if (!queries.length) {
        ctx.log.warning('Full Pipeline enabled but pipelineQueries is empty — skipping');
        return;
    }

    const maxBusinesses = input.pipelineMaxBusinesses ?? 50;
    const fetchReviews = input.pipelineFetchReviews === true;

    ctx.log.info(
        `Full Pipeline: ${queries.length} query(ies), max ${maxBusinesses} business(es), reviews=${fetchReviews ? 'yes' : 'no'}`,
    );

    // Discover more than needed since detail-level filters (phone, rating, …) are
    // applied later during details enrichment, not at the search stage.
    const discoveryTarget = Math.min(240, maxBusinesses * 3);

    // Disable detail-level filters during discovery; they run after details enrichment
    // (where phone/rating/etc. are actually available).
    const searchInput: ActorInput = {
        ...input,
        searchQueries: queries,
        searchMaxResultsPerQuery: discoveryTarget,
        searchMaxPages: Math.min(20, Math.ceil(discoveryTarget / 10)),
        searchEnrichContacts: false,
        filterPreset: 'none',
        filterRequirePhone: false,
        filterRequireWebsite: false,
        filterRequireEmail: false,
        filterMinRating: 0,
        filterMinReviewCount: 0,
        filterExcludeClosed: false,
        filterExcludeAds: false,
    };

    const discovered: BusinessSearchRecord[] = [];
    await runBusinessSearch(searchInput, client, {
        ...ctx,
        pushData: async (record) => {
            discovered.push(record as BusinessSearchRecord);
            return true;
        },
    });

    if (!discovered.length) {
        ctx.log.warning('Full Pipeline: no businesses discovered from search');
        return;
    }

    const businesses = discovered.slice(0, maxBusinesses);
    ctx.log.info(`Full Pipeline: details for ${businesses.length} business(es)`);

    await mapWithConcurrency(businesses, PIPELINE_CONCURRENCY, async (business) => {
        const target = resolvePipelineTarget(business, input.locale ?? 'US');
        ctx.log.info(`Full Pipeline: ${business.name ?? business.url}`);

        try {
            const detailsInput: ActorInput = {
                ...input,
                ...target,
                includeEmailFromWebsite: input.pipelineIncludeEmail ?? true,
            };
            await runBusinessDetails(detailsInput, client, ctx);

            if (!fetchReviews) return;

            const reviewsInput: ActorInput = {
                ...input,
                reviewsBusinessUrls: target.businessUrls,
                reviewsEncBizIds: target.encBizIds,
                reviewsMaxPerBusiness: input.pipelineReviewsMax ?? 5,
                reviewsIncludeBusinessContact: true,
            };
            await runBusinessReviews(reviewsInput, client, ctx);
        } catch (error) {
            ctx.log.warning(`Full Pipeline failed for ${business.name ?? business.url}: ${error instanceof Error ? error.message : String(error)}`);
        }
    });

    ctx.log.info('Full Pipeline: complete');
}
