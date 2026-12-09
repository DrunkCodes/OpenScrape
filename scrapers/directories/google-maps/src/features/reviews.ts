import type { NormalizedInput, RunContext } from '../types.js';
import { LogMessages } from '../utils/actorLog.js';
import { safeErrorMessage } from '../utils/safeLog.js';
import type { MapsClient } from '../utils/mapsClient.js';
import { loadPlaceFromUrl } from '../utils/placeLoader.js';

export async function runReviews(input: NormalizedInput, client: MapsClient, ctx: RunContext): Promise<void> {
    let totalReviews = 0;

    for (const url of input.reviewPlaceUrls) {
        if (totalReviews >= input.maxItems) break;

        try {
            const loaded = await loadPlaceFromUrl(client, url, input, 'review');
            const reviews = loaded.reviews.slice(0, input.reviewsPerPlace);

            if (!reviews.length) {
                ctx.log.warning(LogMessages.reviewsEmpty(loaded.place.title ?? url));
                continue;
            }

            for (const review of reviews) {
                if (totalReviews >= input.maxItems) break;
                await ctx.pushData(review);
                totalReviews += 1;
            }

            ctx.log.info(LogMessages.reviewsLoaded(loaded.place.title ?? url, reviews.length));
        } catch (error) {
            ctx.log.error(LogMessages.placeFailed(url.split('/').pop() ?? 'link'));
            ctx.log.warning(safeErrorMessage(error));
        }
    }
}