/** Place details for explicit Tripadvisor business URLs. */
import type { TripadvisorClient } from '../clients/tripadvisorClient.js';
import { ENRICH_CONCURRENCY } from '../config/constants.js';
import type { NormalizedInput, RunLogger } from '../types.js';
import { LogMessages } from '../utils/actorLog.js';
import { mapWithConcurrencyStreaming } from '../utils/concurrency.js';
import { loadPlace } from '../utils/placeLoader.js';
import type { ScanState } from '../utils/scanState.js';

export async function runPlaceDetails(
    input: NormalizedInput,
    client: TripadvisorClient,
    log: RunLogger,
    state: ScanState,
): Promise<number> {
    let collected = 0;

    await mapWithConcurrencyStreaming(
        input.placeUrls,
        ENRICH_CONCURRENCY,
        async (url) => {
            if (!state.reserve(input.maxItems)) return null;
            try {
                return await loadPlace(client, url, { marketLabel: 'Custom URL' });
            } catch {
                state.release();
                log.warning(LogMessages.placeFailed);
                return null;
            }
        },
        async (record) => {
            if (!record) return;
            await state.push(record);
            collected += 1;
            log.info(LogMessages.placeSaved(record.name ?? 'a business'));
        },
        () => state.canContinue(input.maxItems) && !state.timeExpired,
    );

    return collected;
}
