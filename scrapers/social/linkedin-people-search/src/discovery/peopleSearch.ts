import type { DiscoveryQuery } from './queryPlanner.js';
import {
    expandAlphabetQueriesGeneric,
    expandLocationAliases,
    maxQueryVariantsForTarget,
    norm,
    pagesPerQuery,
    pushUnique,
    quote,
} from './queryCommon.js';

export { maxQueryVariantsForTarget, pagesPerQuery };

/** LinkedIn people-search filters — mirrors the LinkedIn UI fields. */
export interface PeopleSearchFilters {
    keywords: string;
    location?: string;
    currentCompany?: string;
    pastCompany?: string;
    title?: string;
    industry?: string;
    school?: string;
}

const TITLE_SYNONYMS: Record<string, string[]> = {
    'software engineer': ['software developer', 'SWE', 'backend engineer', 'full stack engineer'],
    'data scientist': ['machine learning engineer', 'ML engineer', 'data analyst'],
    'product manager': ['PM', 'product owner', 'product lead'],
    sales: ['account executive', 'business development', 'sales representative'],
    marketing: ['digital marketing', 'growth marketing', 'marketing manager'],
    designer: ['UX designer', 'product designer', 'UI designer'],
    recruiter: ['talent acquisition', 'technical recruiter', 'HR recruiter'],
};

export function buildPeopleFilters(
    keywords: string,
    partial?: Partial<PeopleSearchFilters>,
    defaultLocation?: string,
): PeopleSearchFilters {
    return {
        keywords: norm(partial?.keywords || keywords),
        location: norm(partial?.location ?? defaultLocation),
        currentCompany: norm(partial?.currentCompany),
        pastCompany: norm(partial?.pastCompany),
        title: norm(partial?.title),
        industry: norm(partial?.industry),
        school: norm(partial?.school),
    };
}

export function planPeopleQueries(filters: PeopleSearchFilters, targetCount: number): DiscoveryQuery[] {
    const out: DiscoveryQuery[] = [];
    const kw = norm(filters.keywords);
    const title = norm(filters.title);
    const loc = norm(filters.location);
    const company = norm(filters.currentCompany);
    const pastCo = norm(filters.pastCompany);
    const industry = norm(filters.industry);
    const school = norm(filters.school);

    const role = title || kw;
    const extraKw = title && kw && kw.toLowerCase() !== title.toLowerCase() ? kw : '';
    const site = 'site:linkedin.com/in';

    const coreTerms = [role, extraKw, loc, company, pastCo, industry, school].filter(Boolean).map(quote).join(' ');
    if (coreTerms) pushUnique(out, `${site} ${coreTerms}`, 'linkedin-all-filters', 1);

    const titleKwLoc = [quote(role), extraKw ? quote(extraKw) : '', loc ? quote(loc) : ''].filter(Boolean).join(' ');
    if (titleKwLoc) {
        pushUnique(out, `${site} ${titleKwLoc}`, 'linkedin-title-kw-loc', 2);
        pushUnique(out, `${titleKwLoc} linkedin profile`, 'natural-title-kw-loc', 3);
    }

    if (company) {
        const atCompany = [quote(kw || title), quote(company), loc ? quote(loc) : ''].filter(Boolean).join(' ');
        pushUnique(out, `${site} ${atCompany}`, 'linkedin-current-company', 4);
    }
    if (pastCo) pushUnique(out, `${site} ${quote(kw || title)} ${quote(pastCo)}`, 'linkedin-past-company', 5);
    if (school) {
        pushUnique(out, `${site} ${quote(kw || title)} ${quote(school)} ${loc ? quote(loc) : ''}`.trim(), 'linkedin-school', 6);
    }
    if (industry) {
        pushUnique(out, `${site} ${quote(kw || title)} ${quote(industry)} ${loc ? quote(loc) : ''}`.trim(), 'linkedin-industry', 7);
    }
    if (loc && (kw || title)) {
        pushUnique(out, `${site} ${quote(kw || title)} "${loc}"`, 'linkedin-loc-quoted', 8);
        pushUnique(out, `"${kw || title}" "${loc}" linkedin.com/in`, 'natural-loc', 9);
    }
    if (kw) pushUnique(out, `${site} ${quote(kw)}`, 'keywords-only', 10);

    if (targetCount > 30) expandTitleSynonyms(out, title || kw, loc, company);
    if (targetCount > 50 && loc) expandLocationAliases(out, site, kw || title, loc, company, 30);

    return out.sort((a, b) => a.priority - b.priority);
}

function expandTitleSynonyms(out: DiscoveryQuery[], base: string, loc: string, company: string): void {
    const synonyms = TITLE_SYNONYMS[base.toLowerCase()] ?? [];
    for (const syn of synonyms.slice(0, 4)) {
        const terms = [quote(syn), loc ? quote(loc) : '', company ? quote(company) : ''].filter(Boolean).join(' ');
        pushUnique(out, `site:linkedin.com/in ${terms}`, `synonym-${syn.replace(/\s+/g, '-')}`, 20);
    }
}

export function expandAlphabetQueries(
    filters: PeopleSearchFilters,
    targetCount: number,
    currentCount: number,
): DiscoveryQuery[] {
    return expandAlphabetQueriesGeneric(
        'site:linkedin.com/in',
        [norm(filters.title || filters.keywords), norm(filters.location), norm(filters.currentCompany)],
        targetCount,
        currentCount,
    );
}
