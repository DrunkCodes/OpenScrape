import * as cheerio from 'cheerio';
import { cleanText, toInt } from '../utils/fields.js';
import { extractJsonLd, findByType } from '../utils/jsonld.js';

export interface CompanySnapshot {
    name: string | null;
    website: string | null;
    industry: string | null;
    companySize: string | null;
    employeeCount: number | null;
    headquarters: string | null;
    description: string | null;
    linkedinUrl: string | null;
    logoUrl: string | null;
}

/** Parse a public LinkedIn company page into a lightweight snapshot. */
export function parseCompanySnapshot(html: string, companyUrl: string): CompanySnapshot | null {
    const $ = cheerio.load(html);
    const org = findByType(extractJsonLd($), 'Organization', 'Corporation');
    if (!org) return null;

    const address = org['address'] as Record<string, unknown> | undefined;
    const employees = org['numberOfEmployees'] as Record<string, unknown> | undefined;
    const followerText = cleanText($('.org-top-card-summary-info-list__info-item, .top-card-layout__first-subline').text());
    const hq = address
        ? cleanText(
              [address['streetAddress'], address['addressLocality'], address['addressRegion'], address['addressCountry']]
                  .filter(Boolean)
                  .join(', '),
          )
        : null;

    const website = cleanText(String(org['sameAs'] ?? ''));
    const resolvedWebsite = website && !/linkedin\.com/i.test(website) ? website : null;

    return {
        name: cleanText(String(org['name'] ?? '')),
        website: resolvedWebsite,
        industry: null,
        companySize: followerText && /\d/.test(followerText) ? followerText : null,
        employeeCount: employees ? toInt(employees['value']) : null,
        headquarters: hq,
        description: cleanText(String(org['description'] ?? '')),
        linkedinUrl: companyUrl.split('?')[0],
        logoUrl: typeof org['logo'] === 'object'
            ? (((org['logo'] as Record<string, unknown>)['contentUrl'] as string) ?? null)
            : (org['logo'] as string) ?? null,
    };
}