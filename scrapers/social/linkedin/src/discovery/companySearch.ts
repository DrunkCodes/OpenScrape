import type { DiscoveryQuery } from './queryPlanner.js';
import {
    expandAlphabetQueriesGeneric,
    expandLocationAliases,
    norm,
    pushUnique,
    quote,
} from './queryCommon.js';

/** LinkedIn company-search filters — mirrors LinkedIn company search UI. */
export interface CompanySearchFilters {
    keywords: string;
    location?: string;
    industry?: string;
    companySize?: string;
    headquarters?: string;
}

const INDUSTRY_SYNONYMS: Record<string, string[]> = {
    fintech: ['financial technology', 'financial services', 'banking technology'],
    ai: ['artificial intelligence', 'machine learning', 'deep learning'],
    saas: ['software as a service', 'cloud software', 'B2B software'],
    healthcare: ['health tech', 'medical technology', 'biotech'],
    ecommerce: ['e-commerce', 'online retail', 'marketplace'],
};

export function buildCompanyFilters(
    keywords: string,
    partial?: Partial<CompanySearchFilters>,
    defaultLocation?: string,
): CompanySearchFilters {
    return {
        keywords: norm(partial?.keywords || keywords),
        location: norm(partial?.location ?? defaultLocation),
        industry: norm(partial?.industry),
        companySize: norm(partial?.companySize),
        headquarters: norm(partial?.headquarters),
    };
}

export function planCompanyQueries(filters: CompanySearchFilters, targetCount: number): DiscoveryQuery[] {
    const out: DiscoveryQuery[] = [];
    const kw = norm(filters.keywords);
    const loc = norm(filters.location);
    const industry = norm(filters.industry);
    const size = norm(filters.companySize);
    const hq = norm(filters.headquarters);
    const site = 'site:linkedin.com/company';

    const core = [quote(kw), loc ? quote(loc) : '', industry ? quote(industry) : '', size ? quote(size) : '', hq ? quote(hq) : '']
        .filter(Boolean)
        .join(' ');

    if (core) pushUnique(out, `${site} ${core}`, 'linkedin-all-filters', 1);
    if (kw && loc) {
        pushUnique(out, `${site} ${quote(kw)} "${loc}"`, 'linkedin-kw-loc', 2);
        pushUnique(out, `"${kw}" "${loc}" linkedin company`, 'natural-kw-loc', 3);
    }
    if (kw && industry) {
        pushUnique(out, `${site} ${quote(kw)} ${quote(industry)}`, 'linkedin-industry', 4);
    }
    if (kw && hq) {
        pushUnique(out, `${site} ${quote(kw)} ${quote(hq)}`, 'linkedin-hq', 5);
    }
    if (kw) {
        pushUnique(out, `${site} ${quote(kw)}`, 'keywords-only', 6);
        pushUnique(out, `${quote(kw)} company linkedin`, 'natural-company', 7);
    }

    if (targetCount > 30 && industry) {
        const syns = INDUSTRY_SYNONYMS[industry.toLowerCase()] ?? [];
        for (const syn of syns.slice(0, 3)) {
            pushUnique(out, `${site} ${quote(kw || industry)} ${quote(syn)}`, `industry-syn-${syn}`, 20);
        }
    }

    if (targetCount > 50 && loc) {
        expandLocationAliases(out, site, kw || industry, loc, undefined, 30);
    }

    return out.sort((a, b) => a.priority - b.priority);
}

export function expandCompanyAlphabetQueries(
    filters: CompanySearchFilters,
    targetCount: number,
    currentCount: number,
): DiscoveryQuery[] {
    return expandAlphabetQueriesGeneric(
        'site:linkedin.com/company',
        [norm(filters.keywords), norm(filters.location), norm(filters.industry)],
        targetCount,
        currentCount,
    );
}
