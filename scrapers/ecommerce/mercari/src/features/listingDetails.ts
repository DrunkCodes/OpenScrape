import type { ActorInput, RunContext } from '../types.js';
import type { MercariClient } from '../utils/mercariClient.js';
import { mapItemRecord } from '../utils/mapping.js';
import { LogMessages } from '../utils/actorLog.js';
import { ENRICH_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { MercariRunState } from '../utils/runState.js';
import { safeErrorMessage } from '../utils/safeLog.js';

function extractItemId(urlOrId: string): string | null {
    // Already an ID (24-char hex)
    if (/^[A-Za-z0-9]{24}$/.test(urlOrId)) return urlOrId;

    // Extract from URL: /item/<id>
    const match = urlOrId.match(/\/item\/([A-Za-z0-9]+)/);
    if (match?.[1]) return match[1];

    return null;
}

export async function runListingDetails(
    input: ActorInput,
    client: MercariClient,
    ctx: RunContext,
    state: MercariRunState,
    maxItems: number,
): Promise<void> {
    const country = (input.country as 'US' | 'JP') ?? 'US';
    client.setCountry(country);

    const rawIds = [
        ...(input.itemIds ?? []),
        ...(input.itemUrls ?? []),
    ].map((s) => s.trim()).filter(Boolean);

    const ids = rawIds.map(extractItemId).filter((id): id is string => id !== null);

    if (!ids.length) {
        ctx.log.warning('Listing Details: no valid listing IDs or URLs provided');
        return;
    }

    ctx.log.info(LogMessages.detailsStart(ids.length));

    await mapWithConcurrency(ids, ENRICH_CONCURRENCY, async (id) => {
        if (!(await state.canContinue(maxItems))) return;

        try {
            const item = await client.getItem(id);
            if (item) {
                const record = mapItemRecord(item, country, 'listing_details', 0);
                await ctx.pushData(record, `detail:${id}`);
            } else {
                ctx.log.warning(`Listing ${id} not found`);
            }
        } catch (error) {
            ctx.log.warning(`Listing ${id} unavailable: ${safeErrorMessage(error)}`);
        }
    });

    ctx.log.info(LogMessages.detailsDone(await state.getTotalPushed()));
}
