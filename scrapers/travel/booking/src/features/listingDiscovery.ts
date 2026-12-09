/** Property discovery across destinations. */
import type { BookingClient } from '../clients/bookingClient.js';
import { DESTINATION_CONCURRENCY, SCOPE_FALLBACK_SEGMENT } from '../config/constants.js';
import { collectDestinations, collectProperties, extractStoreData } from '../normalizers/listing.js';
import type { NormalizedInput, NormalizedListingTask, RunLogger } from '../types.js';
import { LogMessages } from '../utils/actorLog.js';
import { mapWithConcurrency } from '../utils/concurrency.js';
import { resolveDestination } from '../utils/destinations.js';
import { applyFilters } from '../utils/filters.js';
import type { ScanState } from '../utils/scanState.js';

function targetFor(input: NormalizedInput, task: NormalizedListingTask, state: ScanState): number {
    let target = state.remaining(input.maxItems);
    if (input.maxPerTask > 0) target = Math.min(target, input.maxPerTask);
    if (task.maxItems > 0) target = Math.min(target, task.maxItems);
    return target;
}

/** Collect one destination end-to-end. Returns the number of records pushed. */
async function collectOne(
    input: NormalizedInput,
    task: NormalizedListingTask,
    client: BookingClient,
    log: RunLogger,
    state: ScanState,
): Promise<number> {
    if (!state.canContinue(input.maxItems)) return 0;

    const target = targetFor(input, task, state);
    if (target <= 0) return 0;

    const resolved = resolveDestination(task.destination);
    log.info(LogMessages.destinationStart(resolved.label));

    let page;
    try {
        page = await client.fetchDocument(resolved.url);
    } catch {
        // Every failure is rebuilt into a fixed user-facing sentence; no
        // internal details are ever surfaced.
        log.warning(LogMessages.unavailable);
        return 0;
    }

    // A city that was not found falls back to a broader scope; skip it so we
    // never mislabel unrelated properties as belonging to the input city.
    if (resolved.scope === 'city' && page.finalUrl.includes(SCOPE_FALLBACK_SEGMENT)) {
        log.warning(LogMessages.unresolved(resolved.label));
        return 0;
    }

    const store = extractStoreData(page.body);
    if (!store) {
        log.warning(LogMessages.unavailable);
        return 0;
    }

    let pushedForTask = 0;

    for (const record of collectProperties(store, resolved.label)) {
        if (pushedForTask >= target) break;
        if (!applyFilters(record, input)) continue;
        if (!state.claim(input.maxItems)) break;
        if (!(await state.pushClaimed(record))) break;
        pushedForTask += 1;
    }

    if (input.includeMarketBreakdown) {
        const destinations = collectDestinations(store, resolved.label);
        for (const record of destinations) {
            if (pushedForTask >= target) break;
            if (!state.claim(input.maxItems)) break;
            if (!(await state.pushClaimed(record))) break;
            pushedForTask += 1;
        }
        if (destinations.length === 0) log.info(LogMessages.marketBreakdownEmpty);
    }

    log.info(LogMessages.destinationComplete(resolved.label, pushedForTask));
    return pushedForTask;
}

export async function runListingDiscovery(
    input: NormalizedInput,
    client: BookingClient,
    log: RunLogger,
    state: ScanState,
): Promise<number> {
    if (!input.listingTasks.length) return 0;

    log.info(LogMessages.runPlan(input.listingTasks.length, DESTINATION_CONCURRENCY));

    const results = await mapWithConcurrency(input.listingTasks, DESTINATION_CONCURRENCY, (task) =>
        collectOne(input, task, client, log, state),
    );

    return results.reduce((total, pushed) => total + pushed, 0);
}
