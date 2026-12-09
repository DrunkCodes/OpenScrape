import type { ActiveFeature, ActorInput, DatasetRecord, RunActorResult, RunContext } from './types.js';
import type { YelpClient } from './utils/yelpClient.js';
import { isYelpUrl } from './config/locales.js';
import { normalizeInput, resolveSearchQueries } from './normalizeInput.js';
import { createFilterStatsCounter } from './utils/filters.js';
import { runBusinessSearch } from './features/businessSearch.js';
import { runBusinessDetails } from './features/businessDetails.js';
import { runBusinessReviews } from './features/businessReviews.js';
import { runBusinessPhotos } from './features/businessPhotos.js';
import { runScrapeByUrl } from './features/scrapeByUrl.js';
import { runCategoryBrowse } from './features/categoryBrowse.js';
import { runEvents } from './features/events.js';
import { runFullPipeline } from './features/fullPipeline.js';
import { isValidWebhookUrl, sendWebhook } from './utils/webhook.js';

const YELP_URL_RE = /(^|\.)yelp\.(com|ca|co\.uk)/i;

const ACTIVE_FEATURE_LABELS: Record<ActiveFeature, string> = {
    search: 'search',
    details: 'details',
    reviews: 'reviews',
    photos: 'photos',
    category: 'category',
    scrape: 'scrape',
    events: 'events',
    pipeline: 'pipeline',
};

export function validateInput(input: ActorInput): void {
    const activeFeature = input.activeFeature ?? 'search';

    switch (activeFeature) {
        case 'search': {
            const hasQueries = resolveSearchQueries(input).length > 0;
            const hasUrls = Boolean(input.searchUrls?.length);
            if (!hasQueries && !hasUrls) {
                throw new Error(
                    'Business Search is enabled but searchQueries (or searchKeywords + searchLocations) is empty.',
                );
            }
            break;
        }
        case 'details': {
            const hasUrls = Boolean(input.businessUrls?.length);
            const hasAliases = Boolean(input.businessAliases?.length);
            const hasIds = Boolean(input.encBizIds?.length);
            if (!hasUrls && !hasAliases && !hasIds) {
                throw new Error(
                    'Business Details is enabled but businessUrls/businessAliases/encBizIds is empty.',
                );
            }
            for (const url of input.businessUrls ?? []) {
                if (!YELP_URL_RE.test(url)) {
                    throw new Error(`Invalid Yelp business URL: ${url}`);
                }
            }
            break;
        }
        case 'reviews': {
            const hasIds = Boolean(input.reviewsEncBizIds?.length);
            const hasUrls = Boolean(input.reviewsBusinessUrls?.length);
            if (!hasIds && !hasUrls) {
                throw new Error(
                    'Business Reviews is enabled but reviewsEncBizIds/reviewsBusinessUrls is empty.',
                );
            }
            for (const url of input.reviewsBusinessUrls ?? []) {
                if (!YELP_URL_RE.test(url)) {
                    throw new Error(`Invalid Yelp business URL: ${url}`);
                }
            }
            break;
        }
        case 'photos': {
            const hasIds = Boolean(input.photosEncBizIds?.length);
            const hasUrls = Boolean(input.photosBusinessUrls?.length);
            if (!hasIds && !hasUrls) {
                throw new Error(
                    'Business Photos is enabled but photosEncBizIds/photosBusinessUrls is empty.',
                );
            }
            for (const url of input.photosBusinessUrls ?? []) {
                if (!YELP_URL_RE.test(url)) {
                    throw new Error(`Invalid Yelp business URL: ${url}`);
                }
            }
            break;
        }
        case 'scrape': {
            if (!input.scrapeUrls?.length) {
                throw new Error('Scrape By URL is enabled but scrapeUrls is empty.');
            }
            for (const url of input.scrapeUrls) {
                if (!isYelpUrl(url, input.locale)) {
                    throw new Error(`Invalid Yelp URL: ${url}`);
                }
            }
            break;
        }
        case 'category': {
            const hasUrls = Boolean(input.categoryUrls?.length);
            const hasNames = Boolean(input.categoryNames?.length);
            if (!hasUrls && !hasNames) {
                throw new Error('Category Browse is enabled but categoryUrls/categoryNames is empty.');
            }
            if (hasNames && !input.categoryLocation?.trim()) {
                throw new Error('Category Browse requires categoryLocation when categoryNames is provided.');
            }
            break;
        }
        case 'events': {
            const hasLocation = Boolean(input.eventsLocation?.trim());
            const hasUrls = Boolean(input.eventsUrls?.length);
            if (!hasLocation && !hasUrls) {
                throw new Error('Events is enabled but eventsLocation/eventsUrls is empty.');
            }
            break;
        }
        case 'pipeline': {
            if (!input.pipelineQueries?.length) {
                throw new Error('Full Pipeline is enabled but pipelineQueries is empty.');
            }
            break;
        }
    }

    const minRating = input.filterMinRating ?? 0;
    const maxRating = input.filterMaxRating ?? 5;
    if (minRating > maxRating) {
        throw new Error('filterMinRating cannot exceed filterMaxRating.');
    }

    if (input.webhookUrl && !isValidWebhookUrl(input.webhookUrl)) {
        throw new Error('Webhook URL must be a valid http or https URL.');
    }
}

export function getEnabledFeatures(input: ActorInput): string[] {
    const activeFeature = input.activeFeature ?? 'search';
    return [ACTIVE_FEATURE_LABELS[activeFeature] ?? activeFeature];
}

export async function runActor(
    rawInput: ActorInput,
    client: YelpClient,
    pushData: (record: DatasetRecord) => Promise<boolean>,
    log: RunContext['log'],
): Promise<RunActorResult> {
    const input = normalizeInput(rawInput);
    validateInput(input);

    const activeFeature = input.activeFeature ?? 'search';
    log.info(`Active feature: ${activeFeature}`);

    const webhookUrl = input.webhookUrl?.trim();
    const webhookFormat = input.webhookFormat === 'slack' ? 'slack' : 'json';
    if (webhookUrl) {
        log.info(`Webhook enabled (${webhookFormat}) — records are saved to the dataset and also sent to your URL.`);
    }

    const filterStats = createFilterStatsCounter();
    let spendingLimitReached = false;
    // Track in-flight webhook deliveries so we can drain them before the run ends.
    const pendingWebhooks: Promise<void>[] = [];
    const ctx: RunContext = {
        pushData: async (record) => {
            if (spendingLimitReached) return false;
            const canContinue = await pushData(record);
            // Stream to the dataset first, then fire-and-forget the webhook so
            // delivery latency never blocks collection.
            if (webhookUrl) {
                pendingWebhooks.push(sendWebhook(record, webhookUrl, webhookFormat, log.warning));
            }
            if (!canContinue) {
                spendingLimitReached = true;
                log.info('Spending limit reached — stopping further collection.');
            }
            return canContinue;
        },
        log,
        filterStats,
    };

    switch (activeFeature) {
        case 'search':
            await runBusinessSearch(input, client, ctx);
            break;
        case 'details':
            await runBusinessDetails(input, client, ctx);
            break;
        case 'reviews':
            await runBusinessReviews(input, client, ctx);
            break;
        case 'photos':
            await runBusinessPhotos(input, client, ctx);
            break;
        case 'scrape':
            await runScrapeByUrl(input, client, ctx);
            break;
        case 'category':
            await runCategoryBrowse(input, client, ctx);
            break;
        case 'events':
            await runEvents(input, client, ctx);
            break;
        case 'pipeline':
            await runFullPipeline(input, client, ctx);
            break;
        default:
            await runBusinessSearch(input, client, ctx);
            break;
    }

    // Drain any in-flight webhook deliveries before finishing.
    if (pendingWebhooks.length) {
        await Promise.allSettled(pendingWebhooks);
    }

    const stats = filterStats.snapshot();
    if (stats.filteredOutCount > 0) {
        log.info(
            `Filter stats: ${stats.passedCount} passed, ${stats.filteredOutCount} filtered out`,
        );
    }

    return { spendingLimitReached };
}
