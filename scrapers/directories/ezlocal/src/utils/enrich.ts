/**
 * Enrichment orchestrator: fills a company row in place with full listing
 * details (from the company's own page) and lead details (from the business
 * website). Rows are never dropped or filtered — fields are only added.
 *
 * Speed rules: the two passes run at the same time whenever the row already
 * carries a website, because the website lookup never needed the company page.
 * Only when the company page is the thing that reveals a website do the passes
 * run one after the other.
 */

import type { BusinessRecord, NormalizedInput } from '../types.js';
import type { EzlocalClient } from './ezlocalClient.js';
import { mergeRecord, parseBusinessPage } from './parse.js';
import { enrichFromWebsite } from './contacts.js';
import { mapWithConcurrency } from './concurrency.js';

/** Full company details from the company's own page. */
async function withCompanyDetails(client: EzlocalClient, rec: BusinessRecord): Promise<BusinessRecord> {
    try {
        const { body, status } = await client.fetchHtml(rec.profileUrl);
        if (status !== 200) return { ...rec, detailsFetched: false };
        const merged = mergeRecord(rec, parseBusinessPage(body, rec));
        merged.detailsFetched = true;
        return merged;
    } catch {
        return { ...rec, detailsFetched: false };
    }
}

/** Lead details from the business's own website. */
async function withWebsiteContacts(client: EzlocalClient, rec: BusinessRecord): Promise<BusinessRecord> {
    if (!rec.website) return rec;
    try {
        const merged = mergeRecord(rec, await enrichFromWebsite(client, rec));
        merged.leadDetails = true;
        return merged;
    } catch {
        return { ...rec, leadDetails: false };
    }
}

/** Enrich one row in place with the enabled passes. */
export async function enrichBusiness(
    client: EzlocalClient,
    rec: BusinessRecord,
    input: NormalizedInput,
): Promise<BusinessRecord> {
    const wantsListing = input.enableListingDetails;
    const wantsLead = input.enableLeadDetails;
    if (!wantsListing && !wantsLead) return rec;

    if (wantsListing && wantsLead) {
        // Both passes at once when the row already knows its website.
        if (rec.website) {
            const [detailed, lead] = await Promise.all([
                withCompanyDetails(client, rec),
                withWebsiteContacts(client, rec),
            ]);
            return mergeRecord(detailed, pickLeadFields(lead));
        }
        const detailed = await withCompanyDetails(client, rec);
        return withWebsiteContacts(client, detailed);
    }

    if (wantsListing) return withCompanyDetails(client, rec);
    return withWebsiteContacts(client, rec);
}

/** The contact fields the website pass contributes, for merging onto the detailed row. */
function pickLeadFields(lead: BusinessRecord): Partial<BusinessRecord> {
    return {
        email: lead.email,
        emails: lead.emails,
        socials: lead.socials,
        instagram: lead.instagram,
        facebook: lead.facebook,
        linkedin: lead.linkedin,
        twitter: lead.twitter,
        leadDetails: lead.leadDetails,
    };
}

/** Map rows through enrichment with bounded concurrency, preserving order. */
export async function enrichAll(
    client: EzlocalClient,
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
