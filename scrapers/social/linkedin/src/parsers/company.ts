import * as cheerio from 'cheerio';
import type { CompanyRecord } from '../types.js';
import { cleanText, nowISO, toInt } from '../utils/fields.js';
import { extractJsonLd, findByType } from '../utils/jsonld.js';

function asArray<T = unknown>(value: unknown): T[] {
    if (Array.isArray(value)) return value as T[];
    if (value === undefined || value === null) return [];
    return [value as T];
}

/** Parse a public company page (no auth) using its JSON-LD Organization block. */
export function parsePublicCompany(
    html: string,
    companyUrl: string,
    options: { includeRaw?: boolean; searchQuery?: string | null } = {},
): CompanyRecord | null {
    const $ = cheerio.load(html);
    const blocks = extractJsonLd($);
    const org = findByType(blocks, 'Organization', 'Corporation');
    if (!org) return null;

    const address = org['address'] as Record<string, unknown> | undefined;
    const employees = org['numberOfEmployees'] as Record<string, unknown> | undefined;
    const universalName = /linkedin\.com\/company\/([^/?#]+)/i.exec(String(org['url'] ?? companyUrl))?.[1] ?? null;

    // Some public pages embed follower / size text in the DOM; grab defensively.
    const followerText = cleanText($('.org-top-card-summary-info-list__info-item, .top-card-layout__first-subline').text());
    const hq = address
        ? cleanText(
              [address['streetAddress'], address['addressLocality'], address['addressRegion'], address['addressCountry']]
                  .filter(Boolean)
                  .join(', '),
          )
        : null;

    return {
        featureType: 'company',
        companyId: null,
        urn: null,
        universalName,
        companyUrl,
        name: cleanText(String(org['name'] ?? '')),
        tagline: null,
        description: cleanText(String(org['description'] ?? '')),
        website: cleanText(String(org['sameAs'] ?? org['url'] ?? '')),
        industry: null,
        companySize: null,
        employeeCount: employees ? toInt(employees['value']) : null,
        followerCount: followerText ? toInt(followerText) : null,
        headquarters: hq,
        founded: null,
        specialties: [],
        logoUrl: typeof org['logo'] === 'object'
            ? (((org['logo'] as Record<string, unknown>)['contentUrl'] as string) ?? null)
            : (org['logo'] as string) ?? null,
        emails: [],
        contactPageUrl: null,
        wikidata: null,
        source: 'public',
        searchQuery: options.searchQuery ?? null,
        scrapedAt: nowISO(),
        raw: options.includeRaw ? org : undefined,
    };
}

/** Parse the authenticated Voyager `organization/companies` response. */
export function parseVoyagerCompany(
    company: Record<string, unknown>,
    companyUrl: string,
    options: { includeRaw?: boolean; searchQuery?: string | null } = {},
): CompanyRecord {
    const staffCountRange = company['staffCountRange'] as Record<string, unknown> | undefined;
    const headquarter = company['headquarter'] as Record<string, unknown> | undefined;
    const address = headquarter?.['address'] as Record<string, unknown> | undefined
        ?? headquarter as Record<string, unknown> | undefined;
    const foundedOn = company['foundedOn'] as Record<string, unknown> | undefined;

    const sizeRange = staffCountRange
        ? `${staffCountRange['start'] ?? ''}${staffCountRange['end'] ? `-${staffCountRange['end']}` : '+'} employees`
        : null;
    const hq = address
        ? cleanText(
              [address['line1'], address['city'], address['geographicArea'], address['country']]
                  .filter(Boolean)
                  .join(', '),
          )
        : null;

    return {
        featureType: 'company',
        companyId: String(company['entityUrn'] ?? '').match(/(\d+)/)?.[1] ?? null,
        urn: (company['entityUrn'] as string) ?? null,
        universalName: (company['universalName'] as string) ?? null,
        companyUrl,
        name: cleanText(String(company['name'] ?? '')),
        tagline: cleanText(String(company['tagline'] ?? '')),
        description: cleanText(String(company['description'] ?? '')),
        website: cleanText(String(company['companyPageUrl'] ?? '')),
        industry: asArray<string>(company['industries']).map((i) => cleanText(String(i))).filter(Boolean).join(', ') || null,
        companySize: sizeRange,
        employeeCount: toInt(company['staffCount']),
        followerCount: toInt((company['followingInfo'] as Record<string, unknown>)?.['followerCount']),
        headquarters: hq,
        founded: foundedOn ? String(foundedOn['year'] ?? '') || null : null,
        specialties: asArray<string>(company['specialities']).map((s) => cleanText(String(s))).filter(Boolean) as string[],
        logoUrl: null,
        emails: [],
        contactPageUrl: null,
        wikidata: null,
        source: 'voyager',
        searchQuery: options.searchQuery ?? null,
        scrapedAt: nowISO(),
        raw: options.includeRaw ? company : undefined,
    };
}
