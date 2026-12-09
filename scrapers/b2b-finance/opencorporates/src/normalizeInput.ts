import type { ActorInput, CompanySort, NormalizedInput, StatusFilter } from './types.js';
import { companyRefFromInput, type CompanyRef } from './utils/mapping.js';
import { UserFacingError } from './utils/safeLog.js';

/** Validation notices are curated by us, so the choke point shows them verbatim. */
function invalid(message: string): UserFacingError {
    return new UserFacingError(message);
}

function clamp(value: number, min: number, max: number): number {
    return Math.min(Math.max(value, min), max);
}

function positiveInt(value: number | undefined, fallback: number): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
    return Math.max(1, Math.floor(value));
}

function arr<T>(value: T[] | undefined): T[] {
    return Array.isArray(value)
        ? value.filter((item) => item !== null && item !== undefined && String(item).trim() !== '')
        : [];
}

function statusFilter(value: StatusFilter | undefined): StatusFilter {
    return value === 'active' || value === 'inactive' ? value : 'all';
}

function sortOrder(value: CompanySort | undefined): CompanySort {
    return value === 'oldest' || value === 'newest' ? value : 'name';
}

/** Companies shared by Company Details, Filings, and Ownership & Control. */
export function resolveCompanyTargets(input: ActorInput): CompanyRef[] {
    const refs = arr(input.companyRefs)
        .map((value) => companyRefFromInput(String(value)))
        .filter((ref): ref is CompanyRef => ref !== null);

    const unique = new Map<string, CompanyRef>();
    for (const ref of refs) unique.set(`${ref.jurisdictionCode}/${ref.companyNumber}`.toLowerCase(), ref);
    return [...unique.values()];
}

/** Entries that look like a company link or `jurisdiction/number` pair. */
export function hasCompanyRefEntries(input: ActorInput): boolean {
    return arr(input.companyRefs).length > 0;
}

export function getEnabledFeatures(input: NormalizedInput | ActorInput): string[] {
    const features: string[] = [];
    if (input.enableCompanySearch) features.push('company_search');
    if (input.enableOfficerSearch) features.push('officers');
    if (input.enableCompanyDetails) features.push('company_details');
    if (input.enableFilings) features.push('filings');
    if (input.enableOwnership) features.push('ownership');
    if (input.enableScrapeByUrl) features.push('scrape_by_url');
    return features;
}

function isValidWebhookUrl(url: string): boolean {
    try {
        const parsed = new URL(url);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
        return false;
    }
}

/** Clear, feature-level validation — one message per missing requirement. */
export function validateInput(input: ActorInput): void {
    if (!getEnabledFeatures(input).length) {
        throw invalid(
            'No features enabled. Enable at least one checkbox (Company Search, People & Officers, Company Details, Filings, Ownership & Control, or Scrape By URL).',
        );
    }

    if (input.enableCompanySearch && !arr(input.searchKeywords).length) {
        throw invalid(
            'Company Search is enabled but no search terms were provided. Add at least one company name or keyword, e.g. "monzo".',
        );
    }

    if (input.enableOfficerSearch && !arr(input.officerKeywords).length) {
        throw invalid(
            'People & Officers is enabled but no names were provided. Add at least one person or surname, e.g. "Piracha".',
        );
    }

    const needsCompanies =
        input.enableCompanyDetails === true || input.enableFilings === true || input.enableOwnership === true;
    if (needsCompanies && !resolveCompanyTargets(input).length) {
        throw invalid(
            hasCompanyRefEntries(input)
                ? 'Could not read any company from the company list. Paste a full company link (e.g. https://opencorporates.com/companies/gb/00445790) or a jurisdiction/number pair (e.g. gb/00445790).'
                : 'Company Details, Filings, and Ownership & Control need at least one company. Paste a full company link (e.g. https://opencorporates.com/companies/gb/00445790) or a jurisdiction/number pair (e.g. gb/00445790).',
        );
    }

    if (input.enableScrapeByUrl && !arr(input.scrapeUrls).length) {
        throw invalid(
            'Scrape By URL is enabled but no links were provided. Paste at least one company, person, or ownership link.',
        );
    }

    const webhookUrl = (input.webhookUrl ?? '').trim();
    if (webhookUrl && !isValidWebhookUrl(webhookUrl)) {
        throw invalid('webhookUrl must be a valid http or https URL.');
    }
}

export function normalizeInput(rawInput: ActorInput): NormalizedInput {
    const searchKeywords = arr(rawInput.searchKeywords).map((value) => String(value).trim());
    const officerKeywords = arr(rawInput.officerKeywords).map((value) => String(value).trim());
    const companyRefs = arr(rawInput.companyRefs).map((value) => String(value).trim());
    const scrapeUrls = arr(rawInput.scrapeUrls).map((value) => String(value).trim());

    const searchMaxResults = clamp(positiveInt(rawInput.searchMaxResults ?? 10, 10), 1, 500);
    const officerMaxResults = clamp(positiveInt(rawInput.officerMaxResults ?? 10, 10), 1, 500);
    const filingsMaxPerCompany = clamp(positiveInt(rawInput.filingsMaxPerCompany ?? 10, 10), 1, 500);
    const ownershipMaxPerCompany = clamp(positiveInt(rawInput.ownershipMaxPerCompany ?? 10, 10), 1, 500);

    // Company Search is the primary discovery feature, so it defaults on.
    const enableCompanySearch = rawInput.enableCompanySearch !== false;
    const enableOfficerSearch = rawInput.enableOfficerSearch === true;
    const enableCompanyDetails = rawInput.enableCompanyDetails === true;
    const enableFilings = rawInput.enableFilings === true;
    const enableOwnership = rawInput.enableOwnership === true;
    const enableScrapeByUrl = rawInput.enableScrapeByUrl === true;

    const normalized: NormalizedInput = {
        ...rawInput,
        enableCompanySearch,
        enableOfficerSearch,
        enableCompanyDetails,
        enableFilings,
        enableOwnership,
        enableScrapeByUrl,
        searchKeywords,
        searchMaxResults,
        searchFetchFullDetails: rawInput.searchFetchFullDetails === true,
        searchJurisdiction: (rawInput.searchJurisdiction ?? '').trim().toLowerCase(),
        searchCompanyType: (rawInput.searchCompanyType ?? '').trim(),
        searchStatus: statusFilter(rawInput.searchStatus),
        searchSort: sortOrder(rawInput.searchSort),
        officerKeywords,
        officerMaxResults,
        officerJurisdiction: (rawInput.officerJurisdiction ?? '').trim().toLowerCase(),
        officerStatus: statusFilter(rawInput.officerStatus),
        companyRefs,
        filingsMaxPerCompany,
        ownershipMaxPerCompany,
        enableLeadDetails: rawInput.enableLeadDetails === true,
        scrapeUrls,
        webhookUrl: (rawInput.webhookUrl ?? '').trim(),
        webhookFormat: rawInput.webhookFormat === 'slack' ? 'slack' : 'json',
        maxItems: 1,
    };

    // The run's ceiling is the sum of the enabled sections' own budgets — the
    // user controls volume entirely from the checkboxes and caps.
    const companies = resolveCompanyTargets(normalized).length;
    let maxItems = 0;
    if (enableCompanySearch && searchKeywords.length) maxItems += searchKeywords.length * searchMaxResults;
    if (enableOfficerSearch && officerKeywords.length) maxItems += officerKeywords.length * officerMaxResults;
    if (enableCompanyDetails) maxItems += companies;
    if (enableFilings) maxItems += companies * filingsMaxPerCompany;
    if (enableOwnership) maxItems += companies * ownershipMaxPerCompany;
    if (enableScrapeByUrl) maxItems += scrapeUrls.length;

    normalized.maxItems = clamp(maxItems || 1, 1, 100_000);
    return normalized;
}
