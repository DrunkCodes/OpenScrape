import type { FeatureType, NormalizedInput, RunContext } from '../types.js';
import { LogMessages } from '../utils/actorLog.js';
import { safeErrorMessage } from '../utils/safeLog.js';
import type { MapsClient } from '../utils/mapsClient.js';
import { loadPlaceFromUrl } from '../utils/placeLoader.js';

export async function runPlaceDetails(
    input: NormalizedInput,
    client: MapsClient,
    ctx: RunContext,
    featureType: FeatureType = 'place',
): Promise<void> {
    let pushed = 0;

    for (const rawUrl of input.placeUrls) {
        if (pushed >= input.maxItems) break;

        try {
            const loaded = await loadPlaceFromUrl(client, rawUrl, input, featureType);

            await ctx.pushData(loaded.place);

            if (input.fetchReviewsOnDetails) {
                for (const review of loaded.reviews) {
                    await ctx.pushData(review);
                }
            }

            pushed += 1;
            ctx.log.info(LogMessages.placeLoaded(loaded.place.title ?? rawUrl));
        } catch (error) {
            ctx.log.error(LogMessages.placeFailed(rawUrl.split('/').pop() ?? 'link'));
            ctx.log.warning(safeErrorMessage(error));
        }
    }
}