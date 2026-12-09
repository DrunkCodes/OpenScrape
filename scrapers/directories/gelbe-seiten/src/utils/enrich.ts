/**
 * Enrichment orchestrator: fills a listing row in place with full details
 * (from the listing's own page) and lead details (from the business website).
 * Rows are never dropped or filtered — fields are only added.
 */

import type { BusinessRecord, NormalizedInput } from '../types.js';
import type { GelbeSeitenClient } from './gelbeSeitenClient.js';
import { mergeRecord, parseDetailPage, parseReviews } from './parse.js';
import { enrichFromWebsite } from './contacts.js';
import { LogMessages } from './actorLog.js';
import { mapWithConcurrency } from './concurrency.js';

const MAX_REVIEWS = 10;

/** Enrich one row with full listing details (and lead details when enabled). */
export async function enrichBusiness(
    client: GelbeSeitenClient,
    rec: BusinessRecord,
    input: NormalizedInput,
): Promise<BusinessRecord> {
    let merged = rec;

    // 1) Full listing details from the listing's own page.
    try {
        const { body, status } = await client.fetchHtml(merged.profileUrl);
        if (status === 200) {
            const patch = parseDetailPage(body, merged);
            // Keep the search-page name when the detail page only repeats it.
            merged = mergeRecord(merged, patch);
            merged.detailsFetched = true;
            if (input.enableReviews) {
                const reviews = parseReviews(body).slice(0, MAX_REVIEWS);
                if (reviews.length) merged.reviews = reviews;
            }
        }
    } catch {
        merged.detailsFetched = false;
    }

    // 2) Lead details from the business's own website.
    if (input.enableLeadDetails && merged.website) {
        try {
            const leadPatch = await enrichFromWebsite(client, merged);
            merged = mergeRecord(merged, leadPatch);
            merged.leadDetails = true;
        } catch {
            merged.leadDetails = false;
        }
    }

    return merged;
}

/** Map rows through enrichment with bounded concurrency, preserving order. */
export async function enrichAll(
    client: GelbeSeitenClient,
    rows: BusinessRecord[],
    input: NormalizedInput,
    concurrency: number,
    onSkip?: (name: string) => void,
): Promise<BusinessRecord[]> {
    return mapWithConcurrency(rows, concurrency, async (rec) => {
        if (client.isHardBlocked()) {
            onSkip?.(rec.name);
            return rec;
        }
        try {
            return await enrichBusiness(client, rec, input);
        } catch {
            onSkip?.(rec.name);
            return rec;
        }
    });
}

export { LogMessages };
