import { paginateSearch, PLACE_ENRICH_CONCURRENCY } from './searchCore.js';
import type { NormalizedInput, RunContext } from '../types.js';
import { NEARBY_CATEGORY_QUERIES } from '../types.js';
import { LogMessages } from '../utils/actorLog.js';
import { mapWithConcurrency } from '../utils/concurrency.js';
import { resolveLocationCoordinates, zoomForRadius } from '../utils/geo.js';
import type { MapsClient } from '../utils/mapsClient.js';
import { SearchRunState } from '../utils/searchState.js';

const NEARBY_CATEGORY_CONCURRENCY = 4;

export async function runNearby(input: NormalizedInput, client: MapsClient, ctx: RunContext): Promise<void> {
    const coords = resolveLocationCoordinates(input.nearbyLocation);
    const zoom = zoomForRadius(input.nearbyRadiusMeters);
    const state = new SearchRunState();

    ctx.log.info(
        `Nearby: ${input.nearbyCategories.length} categories around ${coords.label} (radius ${input.nearbyRadiusMeters}m), up to ${NEARBY_CATEGORY_CONCURRENCY} in parallel, ${PLACE_ENRICH_CONCURRENCY} email fetches per page`,
    );

    await mapWithConcurrency(input.nearbyCategories, NEARBY_CATEGORY_CONCURRENCY, async (category) => {
        if (!(await state.canContinue(input.maxItems))) return;

        const query = NEARBY_CATEGORY_QUERIES[category] ?? category;
        const totalPushed = await state.getTotalPushed();
        const target = Math.min(input.placesPerCategory, input.maxItems - totalPushed);
        if (target <= 0) return;

        const found = await paginateSearch(
            input,
            client,
            ctx,
            {
                query,
                locationLabel: coords.label,
                latitude: coords.lat,
                longitude: coords.lng,
                zoom,
                target,
                featureType: 'nearby',
            },
            state,
        );

        ctx.log.info(LogMessages.nearbyComplete(category, found, target));
    });
}