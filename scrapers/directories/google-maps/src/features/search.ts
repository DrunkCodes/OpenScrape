import { paginateSearch, PLACE_ENRICH_CONCURRENCY } from './searchCore.js';
import type { NormalizedInput, RunContext } from '../types.js';
import { LogMessages } from '../utils/actorLog.js';
import { mapWithConcurrency } from '../utils/concurrency.js';
import { resolveTaskCoordinates } from '../utils/geo.js';
import type { MapsClient } from '../utils/mapsClient.js';
import { SearchRunState } from '../utils/searchState.js';

/** Run multiple keyword+location tasks in parallel. */
export const SEARCH_TASK_CONCURRENCY = 4;

export async function runSearch(input: NormalizedInput, client: MapsClient, ctx: RunContext): Promise<void> {
    const state = new SearchRunState();

    ctx.log.info(
        `Search: ${input.searchTasks.length} task(s), up to ${SEARCH_TASK_CONCURRENCY} in parallel, ${PLACE_ENRICH_CONCURRENCY} email fetches per page`,
    );

    await mapWithConcurrency(input.searchTasks, SEARCH_TASK_CONCURRENCY, async (task) => {
        if (!(await state.canContinue(input.maxItems))) return;

        const coords = resolveTaskCoordinates(task);
        const totalPushed = await state.getTotalPushed();
        const target = Math.min(task.placesPerQuery, input.maxItems - totalPushed);
        if (target <= 0) return;

        const locationLabel = task.location || coords.label;

        ctx.log.info(
            `Search task ${task.taskIndex + 1}: "${task.query}" in "${locationLabel}" (target ${target})`,
        );

        const found = await paginateSearch(
            input,
            client,
            ctx,
            {
                query: task.query,
                locationLabel,
                latitude: coords.lat,
                longitude: coords.lng,
                zoom: task.zoom,
                target,
                featureType: 'search',
                taskIndex: task.taskIndex,
                searchTaskLabel: task.label,
            },
            state,
        );

        ctx.log.info(LogMessages.searchComplete(task.label, found, target));
    });
}