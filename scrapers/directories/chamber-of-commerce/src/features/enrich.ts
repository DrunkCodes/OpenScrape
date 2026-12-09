/**
 * Lead details — shared by every feature that discovers businesses. Details
 * are merged into the SAME row (enrich in place): a row is never dropped, and
 * a failed lookup leaves the collected card intact.
 */
import type { BusinessRecord, RunContext } from '../types.js';
import { ChamberClient } from '../utils/chamberofcommerceClient.js';
import { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';
import { parseProfilePage } from '../utils/parse.js';
import { applyProfileEnrichment } from '../utils/mapping.js';
import { jitterPause, mapWithConcurrency } from '../utils/concurrency.js';

export interface PendingRecord {
    record: BusinessRecord;
    dedupeKey: string;
}

/** Fetch each row's business page and merge what it publishes. */
export async function enrichRecords(
    pending: PendingRecord[],
    client: ChamberClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
    concurrency: number,
): Promise<void> {
    if (!pending.length) return;
    ctx.log.info(LogMessages.leadStart(pending.length));
    let enriched = 0;

    for (let i = 0; i < pending.length; i += concurrency) {
        if (!(await state.canContinue(maxItems))) return;
        const chunk = pending.slice(i, i + concurrency);

        await mapWithConcurrency(chunk, concurrency, async ({ record }) => {
            const profileUrl = record.profileUrl;
            if (!profileUrl) return;
            try {
                const res = await client.fetchHtml(profileUrl);
                if (!res.ok) {
                    ctx.log.warning(LogMessages.leadFailed(record.listingId ?? record.name));
                    return;
                }
                const profile = parseProfilePage(res.body, profileUrl);
                // The business's own site is the best source of a real mailbox —
                // only looked up when the listing itself publishes none.
                const contacts =
                    profile.website && !profile.email
                        ? await client.fetchWebsiteContacts(profile.website)
                        : null;
                applyProfileEnrichment(record, profile, contacts);
                enriched += 1;
            } catch {
                ctx.log.warning(LogMessages.leadFailed(record.listingId ?? record.name));
            }
        });

        await jitterPause(100, 300);
    }

    if (enriched) ctx.log.info(LogMessages.leadDone(enriched));
}
