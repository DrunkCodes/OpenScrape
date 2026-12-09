/**
 * Shared enrichment helpers. Everything here is additive: a failure simply
 * leaves the company row without the extra fields, and the row is still saved.
 */

import type { LeadDetails } from '../types.js';
import type { CompaniesHouseClient, CompanyProfile } from './companiesHouseClient.js';
import { EMPTY_LEAD_DETAILS } from './mapping.js';
import { enrichCompanyLeadDetails } from './leadDetails.js';

/** Load the full registered profile for a company; null when it cannot be read. */
export async function loadCompanyProfile(
    client: CompaniesHouseClient,
    companyNumber: string,
): Promise<CompanyProfile | null> {
    try {
        return await client.getCompanyProfile(companyNumber);
    } catch {
        return null;
    }
}

/** Look up publicly available contact details; empty when nothing is found. */
export async function loadLeadDetails(
    client: CompaniesHouseClient,
    companyName: string | null,
    location?: string | null,
): Promise<LeadDetails> {
    if (!companyName?.trim()) return EMPTY_LEAD_DETAILS;
    try {
        return await enrichCompanyLeadDetails(client, companyName, { location: location ?? null });
    } catch {
        return EMPTY_LEAD_DETAILS;
    }
}
