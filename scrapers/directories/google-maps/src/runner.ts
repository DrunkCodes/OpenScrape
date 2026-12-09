import { runNearby } from './features/nearby.js';
import { runPlaceDetails } from './features/placeDetails.js';
import { runReviews } from './features/reviews.js';
import { runScrapeByUrl } from './features/scrapeByUrl.js';
import { runSearch } from './features/search.js';
import { normalizeInput } from './normalizeInput.js';
import type { ActorInput, DatasetRecord, NormalizedInput, RunContext } from './types.js';
import { LogMessages } from './utils/actorLog.js';
import type { MapsClient } from './utils/mapsClient.js';
import { sendWebhook } from './utils/webhook.js';

export function getEnabledFeatures(input: NormalizedInput): string[] {
    const features: string[] = [];
    if (input.enableSearch) features.push('search');
    if (input.enableNearby) features.push('nearby');
    if (input.enablePlaceDetails) features.push('place_details');
    if (input.enableReviews) features.push('reviews');
    if (input.enableScrapeByUrl) features.push('scrape_by_url');
    if (input.leadMode) features.push('lead_filters');
    return features;
}

function isValidWebhookUrl(url: string): boolean {
    try {
        const parsed = new URL(url);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
        return false;
    }
}

export function validateInput(input: NormalizedInput): void {
    const enabled = getEnabledFeatures(input).filter((f) => f !== 'lead_filters');
    if (!enabled.length) {
        throw new Error('No features enabled. Enable at least one feature checkbox.');
    }

    if (input.enableSearch && !input.searchTasks.length) {
        throw new Error('Search is enabled but no search tasks are defined. Add at least one keyword + location pair.');
    }

    if (input.enableNearby) {
        if (!input.nearbyCategories.length) {
            throw new Error('Nearby Discovery is enabled but no categories are selected.');
        }
        if (!input.nearbyLocation.trim()) {
            throw new Error('Nearby Discovery is enabled but no location is set. Enter a city or area name.');
        }
    }

    if (input.enablePlaceDetails && !input.placeUrls.length) {
        throw new Error('Place Details is enabled but placeUrls is empty.');
    }

    if (input.enableReviews && !input.reviewPlaceUrls.length) {
        throw new Error('Reviews is enabled but reviewPlaceUrls is empty.');
    }

    if (input.enableScrapeByUrl && !input.scrapeUrls.length) {
        throw new Error('Scrape By URL is enabled but scrapeUrls is empty.');
    }

    if (input.webhookUrl && !isValidWebhookUrl(input.webhookUrl)) {
        throw new Error('webhookUrl must be a valid http or https URL.');
    }
}

export async function runActor(
    rawInput: ActorInput,
    client: MapsClient,
    pushData: (record: DatasetRecord) => Promise<void>,
    log: RunContext['log'],
): Promise<void> {
    const input = normalizeInput(rawInput);
    validateInput(input);

    const enabled = getEnabledFeatures(input);
    log.info(`Enabled features: ${enabled.join(', ')}`);
    if (input.hadSearchReviewsRequested) {
        log.warning(LogMessages.searchReviewsDisabled);
    }
    if (rawInput.enableReviews === true || rawInput.fetchReviewsOnDetails === true) {
        log.warning(LogMessages.reviewsFeatureDisabled);
    }
    if (input.hadExtendedDetailsRequested) {
        log.warning(LogMessages.extendedDetailsDisabled);
    }
    if (input.webhookUrl) {
        log.info(`Webhook enabled (${input.webhookFormat}) — records are saved to the dataset and also POSTed to your URL.`);
    }

    const ctx: RunContext = {
        pushData: async (record) => {
            await pushData(record);
            if (input.webhookUrl) {
                await sendWebhook(record, input.webhookUrl, input.webhookFormat, log.warning);
            }
        },
        log,
    };

    if (input.enableSearch) await runSearch(input, client, ctx);
    if (input.enableNearby) await runNearby(input, client, ctx);
    if (input.enablePlaceDetails) await runPlaceDetails(input, client, ctx);
    if (input.enableReviews) await runReviews(input, client, ctx);
    if (input.enableScrapeByUrl) await runScrapeByUrl(input, client, ctx);
}