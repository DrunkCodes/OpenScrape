/**
 * Lead-details pass: adds outreach fields (email, emails, social profiles) to a
 * company row by reading the company's own website.
 *
 * Best-effort and additive only — a company without a published website, or one
 * whose site cannot be read, is still exported with `leadDetails: false`.
 */

import type { CompanyRecord } from '../types.js';
import type { ClutchClient } from './clutchClient.js';
import { enrichFromWebsite } from './contacts.js';
import { mergeRecord } from './parse.js';

export interface LeadDetailsResult {
    record: CompanyRecord;
    enriched: boolean;
}

/** Run the lead pass for one row. Never throws. */
export async function applyLeadDetails(
    client: ClutchClient,
    record: CompanyRecord,
): Promise<LeadDetailsResult> {
    if (!record.website) return { record: { ...record, leadDetails: false }, enriched: false };
    try {
        const patch = await enrichFromWebsite(client, record);
        const merged = mergeRecord(record, patch);
        const enriched = Boolean(merged.email || merged.emails?.length || merged.socials?.length);
        return { record: { ...merged, leadDetails: enriched }, enriched };
    } catch {
        return { record: { ...record, leadDetails: false }, enriched: false };
    }
}
