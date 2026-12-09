/**
 * Record construction helpers. Keeps the published row shape in one place so
 * every feature emits identical fields, and merges enrichment in place without
 * ever dropping a value already collected.
 */
import type { CompanyRecord } from '../types.js';
import { displayNameFromDomain, profileUrl } from './slugs.js';

/** Skeleton company row for a domain — used by Scrape By URL. */
export function buildBaseCompany(
    domain: string,
    meta: { taskIndex?: number; taskLabel?: string } = {},
): CompanyRecord {
    return {
        type: 'company',
        featureType: 'scrape_by_url',
        platform: 'trustpilot',
        companyId: null,
        name: displayNameFromDomain(domain),
        domain,
        profileUrl: profileUrl(domain),
        website: `https://${domain}`,
        detailsFetched: false,
        searchQuery: null,
        searchTaskIndex: meta.taskIndex ?? null,
        searchTaskLabel: meta.taskLabel ?? null,
        categoryId: null,
        position: null,
        scrapedAt: new Date().toISOString(),
    };
}

function isBlank(value: unknown): boolean {
    if (value === undefined || value === null || value === '') return true;
    if (Array.isArray(value) && value.length === 0) return true;
    return false;
}

/** Fields that should always take the fresher (enriched) value. */
const OVERRIDE_KEYS = new Set([
    'name',
    'rating',
    'stars',
    'reviewCount',
    'reviewCountLast12Months',
    'detailsFetched',
    'companyId',
    'profileImageUrl',
]);

/**
 * Merge an enriched patch onto a company row. Existing data is never removed:
 * a field is only replaced when it was empty, or when it is one of the fields
 * that should reflect the freshest profile value.
 */
export function mergeCompany(base: CompanyRecord, patch: Partial<CompanyRecord>): CompanyRecord {
    const out: Record<string, unknown> = { ...base };
    for (const [key, value] of Object.entries(patch)) {
        if (value === undefined || value === null || value === '') continue;
        if (OVERRIDE_KEYS.has(key) || isBlank(out[key])) {
            out[key] = value;
        }
    }
    out.scrapedAt = new Date().toISOString();
    return out as CompanyRecord;
}
