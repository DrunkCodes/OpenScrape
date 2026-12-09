/**
 * Shared enrichment helpers. Everything here is additive: a failure simply
 * leaves the company row without the extra fields, and the row is still saved.
 */

import type { LeadDetails } from '../types.js';
import type { CompanyProfile, OpenCorporatesClient, StatementDetail } from './openCorporatesClient.js';
import { EMPTY_LEAD_DETAILS } from './mapping.js';
import { enrichCompanyLeadDetails } from './leadDetails.js';

/** Load the full public company profile; null when it cannot be read. */
export async function loadCompanyProfile(
    client: OpenCorporatesClient,
    jurisdictionCode: string,
    companyNumber: string,
): Promise<CompanyProfile | null> {
    try {
        return await client.getCompanyProfile(jurisdictionCode, companyNumber);
    } catch {
        return null;
    }
}

/** Load one ownership record in full; null when it cannot be read. */
export async function loadStatementDetail(
    client: OpenCorporatesClient,
    statementId: string,
): Promise<StatementDetail | null> {
    try {
        return await client.getStatementDetail(statementId);
    } catch {
        return null;
    }
}

/** Look up publicly available contact details; empty when nothing is found. */
export async function loadLeadDetails(
    client: OpenCorporatesClient,
    companyName: string | null,
): Promise<LeadDetails> {
    if (!companyName?.trim()) return EMPTY_LEAD_DETAILS;
    try {
        return await enrichCompanyLeadDetails(client, companyName);
    } catch {
        return EMPTY_LEAD_DETAILS;
    }
}
