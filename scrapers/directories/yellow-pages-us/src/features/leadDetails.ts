/**
 * Lead details — the opt-in enrichment phase.
 *
 * When "Add lead details" is on, each business is enriched with the contact
 * information its own public website carries: public email addresses and
 * social profiles. Phone/website/category data from the directory is always
 * kept; enrichment only ever adds fields to the SAME row.
 *
 * Every business is exported whether or not extra details are found — nothing
 * is filtered on completeness, so the output is complete and the run length
 * stays predictable.
 */

import type { BusinessRecord } from '../types.js';
import type { YellowPagesClient } from '../utils/yellowpagesClient.js';
import { mergeLeadDetails } from '../utils/mapping.js';
import { crawlSiteForContacts } from '../utils/websiteContact.js';
import { SITE_CONCURRENCY } from '../utils/concurrency.js';

export interface LeadDetailsOptions {
    /** Max extra pages checked on a business's own website. */
    maxSitePages: number;
}

/**
 * Collect extra lead details for one business row, in place.
 * Failures are swallowed — a row is never dropped because enrichment failed.
 */
export async function enrichWithLeadDetails(
    record: BusinessRecord,
    client: YellowPagesClient,
    options: LeadDetailsOptions,
): Promise<BusinessRecord> {
    if (!record.website) return { ...record, leadEnriched: true };

    try {
        const contacts = await crawlSiteForContacts(
            (url) => client.fetchThirdParty(url),
            record.website,
            { maxCandidates: options.maxSitePages, concurrency: SITE_CONCURRENCY },
        );
        return mergeLeadDetails(record, contacts);
    } catch {
        // Never expose the raw failure — keep the row exactly as it was.
        return { ...record, leadEnriched: true };
    }
}
