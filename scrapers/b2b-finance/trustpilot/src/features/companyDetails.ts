/**
 * Company details — enrich a company row IN PLACE with its full profile.
 *
 * Enrichment only ADDS fields to the same row; it never filters a company out,
 * so the output count and run cost stay predictable regardless of how much
 * detail a profile publishes. Best-effort: the row is always exported.
 */
import type { CompanyRecord } from '../types.js';
import { mergeCompany } from '../utils/mapping.js';
import { companyDetailPatch, companyUnitFromPage, getPageProps } from '../utils/parse.js';
import { profileUrl, toDomain } from '../utils/slugs.js';
import type { TrustpilotClient } from '../utils/trustpilotClient.js';

/** Load a company profile page and merge it onto the row. Never throws. */
export async function enrichCompany(record: CompanyRecord, client: TrustpilotClient): Promise<CompanyRecord> {
    const domain = record.domain ?? (record.profileUrl ? toDomain(record.profileUrl) : null);
    if (!domain) return record;

    const url = record.profileUrl ?? profileUrl(domain);
    try {
        const { body } = await client.fetchHtml(url);
        const pageProps = getPageProps(body);
        if (!pageProps) return record;
        const unit = companyUnitFromPage(pageProps);
        if (!unit) return record;
        return mergeCompany(record, companyDetailPatch(unit));
    } catch {
        // Best-effort enrichment: the row still ships, just without details.
        return record;
    }
}
