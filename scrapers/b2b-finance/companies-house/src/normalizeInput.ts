import type { ActorInput, IndustrySearchTask, NormalizedInput, SearchPlanItem } from './types.js';
import { companyNumberFromInput, looksLikeCompanyNumber } from './utils/mapping.js';
import { resolveIndustryKeyword, resolveIndustryPreset } from './utils/industryLookup.js';
import { parseCustomerBrief } from './utils/customerBrief.js';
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

function text(value: string | undefined): string {
    return (value ?? '').trim();
}

/**
 * Industry codes are entered one per list entry, but pasting "62020, 70229"
 * into a single box is common — so entries are split before use.
 */
export function splitSicCodes(value: string[] | undefined): string[] {
    return arr(value)
        .flatMap((entry) => String(entry).split(/[\s,;]+/))
        .map((code) => code.trim())
        .filter(Boolean);
}

/** SIC industry codes are 4–5 digits (e.g. 62020, 47110). */
export function isValidSicCode(code: string): boolean {
    return /^\d{4,5}$/.test(code);
}

/** Valid, de-duplicated industry codes. */
export function normalizeSicCodes(value: string[] | undefined): string[] {
    return [...new Set(splitSicCodes(value).filter(isValidSicCode))];
}

/**
 * A number that looks like an industry code but is not one fails loudly rather
 * than being silently treated as a trade name.
 */
function assertValidIndustryInput(rawInput: ActorInput): void {
    const badCodes = (rawInput.industrySearches ?? [])
        .map((task) => String(task?.industry ?? '').trim())
        .filter((entry) => /^\d+$/.test(entry) && !isValidSicCode(entry));
    if (badCodes.length) {
        throw invalid(
            `Invalid industry code(s): ${badCodes.join(', ')}. Codes are 4–5 digits, e.g. 43220 (plumbing) or 62020 (IT consultancy) — or just type the trade in words.`,
        );
    }
}

/** True when any structured company-search filter is set. */
export function hasAdvancedFilters(input: ActorInput): boolean {
    return Boolean(
        text(input.searchLocation) ||
            text(input.searchStatus) ||
            text(input.searchCompanyType) ||
            text(input.searchNameExcludes) ||
            text(input.searchIncorporatedFrom) ||
            text(input.searchIncorporatedTo) ||
            text(input.searchDissolvedFrom) ||
            text(input.searchDissolvedTo),
    );
}

/** Company numbers shared by Company Details, Officers, Filings, Charges, and Ownership. */
export function resolveCompanyTargets(input: ActorInput): string[] {
    const numbers = [...arr(input.companyNumbers), ...arr(input.companyUrls)]
        .map((value) => companyNumberFromInput(String(value)))
        .filter((value): value is string => Boolean(value));
    return [...new Set(numbers)];
}

export function getEnabledFeatures(input: NormalizedInput | ActorInput): string[] {
    const features: string[] = [];
    if (input.enableIndustrySearch || input.enableNameSearch) features.push('company_search');
    if (input.enableCompanyDetails) features.push('company_details');
    if (input.enableOfficers) features.push('officers');
    if (input.enableFilingHistory) features.push('filing_history');
    if (input.enableCharges) features.push('charges_insolvency');
    if (input.enableSignificantControl) features.push('ownership');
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
    const companies = resolveCompanyTargets(input);
    const unresolvedIndustry = input.unresolvedIndustryKeywords ?? [];

    if (!getEnabledFeatures(input).length) {
        throw invalid(
            'No features enabled. Enable at least one checkbox (Search by industry, Search by company name, Company Details, Officers & Directors, Filing History, Charges & Insolvency, Ownership, or Scrape By URL).',
        );
    }

    // Once normalized, the plan is the truth.
    const plan = input.searchPlan;
    const hasFilters = hasAdvancedFilters(input);
    const industryRows = (input.industrySearches ?? []).filter((task) => task && text(task.industry)).length;
    const hasSearchInput = plan
        ? plan.length > 0
        : arr(input.searchKeywords).length > 0 || industryRows > 0 || hasFilters;
    // A generic "everything in this location" fallback is not a substitute for
    // an industry the user asked for that matched nothing.
    const hasRealSearch = plan ? plan.some((item) => item.keyword || item.sicCode) : hasSearchInput;

    if (input.enableIndustrySearch && unresolvedIndustry.length && !hasRealSearch) {
        throw invalid(
            `No industry matched ${unresolvedIndustry.map((entry) => `"${entry}"`).join(', ')}. ` +
                'Try a plainer trade such as "plumbing", "software", or "restaurant", or type the sector name exactly as it appears in the ready-made list.',
        );
    }

    if (input.enableIndustrySearch && !industryRows && !hasFilters) {
        throw invalid(
            'Search by industry is on but no industries were listed. Add a row such as "plumbing" in Leeds, or switch the section off.',
        );
    }

    if (input.enableNameSearch && !arr(input.searchKeywords).length && !hasFilters) {
        throw invalid(
            'Search by company name is on but no names or numbers were listed. Add a name such as "monzo", or switch the section off.',
        );
    }

    // Nothing reachable but a search section is switched on — say so plainly.
    if (plan && plan.length === 0 && (input.enableIndustrySearch || input.enableNameSearch)) {
        throw invalid('Nothing to search for. Add an industry, a company name or number, or a filter such as a location.');
    }

    if (input.enableCompanyDetails && !companies.length) {
        throw invalid(
            'Company Details is enabled but the companyNumbers and companyUrls list is empty. Add at least one company number, e.g. 09446231.',
        );
    }

    if (input.enableOfficers && !companies.length) {
        throw invalid('Officers & Directors is enabled but the "Companies to look up" list is empty. Add at least one company number or company link.');
    }

    if (input.enableFilingHistory && !companies.length) {
        throw invalid('Filing History is enabled but the "Companies to look up" list is empty. Add at least one company number or company link.');
    }

    if (input.enableCharges && !companies.length) {
        throw invalid('Charges & Insolvency is enabled but the "Companies to look up" list is empty. Add at least one company number or company link.');
    }

    if (input.enableSignificantControl && !companies.length) {
        throw invalid('Ownership is enabled but the "Companies to look up" list is empty. Add at least one company number or company link.');
    }

    if (input.enableScrapeByUrl) {
        const urls = arr(input.scrapeUrls);
        if (!urls.length) {
            throw invalid('Scrape By URL is enabled but scrapeUrls is empty. Paste at least one company page link.');
        }
        for (const url of urls) {
            if (!companyNumberFromInput(String(url))) {
                throw invalid(
                    `Invalid company link: ${url}. Use a company page link such as https://find-and-update.company-information.service.gov.uk/company/00445790 or a company number.`,
                );
            }
        }
    }

    if (input.webhookUrl && !isValidWebhookUrl(input.webhookUrl)) {
        throw invalid('webhookUrl must be a valid http or https URL.');
    }
}

interface PlanSection {
    defaultAmount: number;
    fullDetails: boolean;
    contactDetails: boolean;
}

interface PlanOptions {
    /** Present only when "Search by industry" is switched on. */
    industry?: PlanSection & { tasks: IndustrySearchTask[] };
    /** Present only when "Search by company name" is switched on. */
    name?: PlanSection & { entries: string[] };
    perKeyword: number;
    defaultLocation: string;
    filtersOnly: boolean;
}

/**
 * One place where every discovery path becomes a concrete search. Each entry
 * carries its own location and row cap, so the search feature does no
 * interpretation of its own.
 *
 * Identical searches are collapsed: the same industry in the same town, asked
 * for twice (say once in the brief and once in the list), is still one search
 * and one set of rows.
 */
function buildSearchPlan(opts: PlanOptions): { plan: SearchPlanItem[]; unresolved: string[] } {
    const plan: SearchPlanItem[] = [];
    const unresolved: string[] = [];
    const seen = new Set<string>();

    const add = (item: SearchPlanItem) => {
        const key = `${item.keyword}|${item.sicCode ?? ''}|${item.location.toLowerCase()}`;
        if (seen.has(key)) return;
        seen.add(key);
        plan.push(item);
    };

    const industry = opts.industry;
    if (industry) {
        for (const task of industry.tasks) {
            const entry = text(task.industry);
            const location = text(task.location) || opts.defaultLocation;
            const amount = clamp(positiveInt(task.maxCompanies, industry.defaultAmount), 1, 500);
            const enrich = { fullDetails: industry.fullDetails, contactDetails: industry.contactDetails };

            if (!entry) {
                // A row with only a location is a legitimate "everyone here" search.
                if (location) add({ label: 'filtered search', keyword: '', sicCode: null, location, amount, ...enrich });
                continue;
            }

            const literalCode = normalizeSicCodes([entry])[0];
            if (literalCode) {
                add({ label: `industry code ${literalCode}`, keyword: '', sicCode: literalCode, location, amount, ...enrich });
                continue;
            }

            const preset = resolveIndustryPreset(entry);
            if (preset) {
                for (const code of preset.codes) add({ label: preset.label, keyword: '', sicCode: code, location, amount, ...enrich });
                continue;
            }

            const matches = resolveIndustryKeyword(entry, opts.perKeyword);
            if (!matches.length) {
                unresolved.push(entry);
                continue;
            }
            for (const match of matches) add({ label: entry, keyword: '', sicCode: match.code, location, amount, ...enrich });
        }
    }

    const name = opts.name;
    if (name) {
        const enrich = { fullDetails: name.fullDetails, contactDetails: name.contactDetails };
        for (const keyword of name.entries) {
            if (looksLikeCompanyNumber(keyword)) continue; // numbers are looked up directly
            add({
                label: keyword,
                keyword,
                sicCode: null,
                location: opts.defaultLocation,
                amount: name.defaultAmount,
                ...enrich,
            });
        }
    }

    // "Everything in this location" still belongs to whichever search is on.
    const fallback = industry ?? name;
    if (!plan.length && fallback && opts.filtersOnly) {
        add({
            label: 'filtered search',
            keyword: '',
            sicCode: null,
            location: opts.defaultLocation,
            amount: fallback.defaultAmount,
            fullDetails: fallback.fullDetails,
            contactDetails: fallback.contactDetails,
        });
    }

    return { plan, unresolved };
}

export function normalizeInput(rawInput: ActorInput): NormalizedInput {
    assertValidIndustryInput(rawInput);

    const notes: string[] = [];
    const runNotes: string[] = [];
    const briefText = text(rawInput.customerBrief);
    const brief = parseCustomerBrief(briefText);
    const briefApplied = Boolean(briefText);

    const nameEntries = arr(rawInput.searchKeywords).map((value) => String(value).trim());
    const companyNumbers = arr(rawInput.companyNumbers).map((value) => String(value).trim());
    const companyUrls = arr(rawInput.companyUrls).map((value) => String(value).trim());
    const scrapeUrls = arr(rawInput.scrapeUrls).map((value) => String(value).trim());
    const industryCodesPerKeyword = clamp(positiveInt(rawInput.industryCodesPerKeyword ?? 3, 3), 1, 5);

    const briefMaxResults = rawInput.searchMaxResults === undefined ? brief.maxResults : undefined;
    const industryMaxResults = clamp(
        positiveInt(rawInput.industryMaxResults ?? briefMaxResults ?? 10, 10),
        1,
        500,
    );
    const nameMaxResults = clamp(positiveInt(rawInput.nameMaxResults ?? briefMaxResults ?? 10, 10), 1, 500);
    const officersMaxPerCompany = clamp(positiveInt(rawInput.officersMaxPerCompany ?? 10, 10), 1, 500);
    const filingHistoryMaxPerCompany = clamp(positiveInt(rawInput.filingHistoryMaxPerCompany ?? 10, 10), 1, 1000);
    const chargesMaxPerCompany = clamp(positiveInt(rawInput.chargesMaxPerCompany ?? 10, 10), 1, 500);
    const significantControlMaxPerCompany = clamp(positiveInt(rawInput.significantControlMaxPerCompany ?? 10, 10), 1, 500);

    let searchLocation = text(rawInput.searchLocation);
    if (!searchLocation && brief.location) searchLocation = brief.location;
    else if (searchLocation && brief.location) notes.push('Brief → location ignored: you already set a location');

    // ── The brief fills gaps; it never overrides what the user typed ──
    const listedTasks: IndustrySearchTask[] = Array.isArray(rawInput.industrySearches)
        ? rawInput.industrySearches.filter((task) => task && typeof task === 'object')
        : [];

    let searchStatus = text(rawInput.searchStatus);
    if (searchStatus) {
        if (brief.status || brief.statusExplicitlyAny) notes.push('Brief → company status ignored: you already set a status');
    } else if (brief.statusExplicitlyAny) {
        notes.push('Brief → company status: active and dissolved');
    } else if (brief.status) {
        searchStatus = brief.status;
    }

    const incorporatedFrom = text(rawInput.searchIncorporatedFrom) || brief.incorporatedFrom || '';
    const incorporatedTo = text(rawInput.searchIncorporatedTo) || brief.incorporatedTo || '';
    const dissolvedFrom = text(rawInput.searchDissolvedFrom);
    const dissolvedTo = text(rawInput.searchDissolvedTo);

    const enableIndustrySearch = rawInput.enableIndustrySearch !== false;
    const enableNameSearch = rawInput.enableNameSearch === true;
    const enableCompanyDetails = rawInput.enableCompanyDetails === true;
    const enableOfficers = rawInput.enableOfficers === true || brief.enableOfficers === true;
    const enableFilingHistory = rawInput.enableFilingHistory === true || brief.enableFilingHistory === true;
    const enableCharges = rawInput.enableCharges === true || brief.enableCharges === true;
    const enableSignificantControl = rawInput.enableSignificantControl === true || brief.enableSignificantControl === true;
    const enableScrapeByUrl = rawInput.enableScrapeByUrl === true;

    const industryFullDetails = rawInput.industryFullDetails === true || brief.fullDetails === true;
    const nameFullDetails = rawInput.nameFullDetails === true || brief.fullDetails === true;
    const industryContactDetails = rawInput.industryContactDetails === true || brief.contactDetails === true;
    const nameContactDetails = rawInput.nameContactDetails === true || brief.contactDetails === true;
    const lookupContactDetails = rawInput.lookupContactDetails === true || brief.contactDetails === true;

    // The brief's industry joins your own rows rather than replacing them, and
    // identical searches collapse, so nothing is ever run twice.
    const tasks = [...listedTasks];
    if (!enableIndustrySearch && listedTasks.length) {
        runNotes.push(
            `Note → Search by industry is switched off — your ${listedTasks.length} industry row(s) were not searched.`,
        );
    }
    if (!enableNameSearch && nameEntries.length) {
        runNotes.push(
            `Note → Search by company name is switched off — your ${nameEntries.length} saved name(s) were not searched.`,
        );
    }

    if (brief.industry) {
        if (enableIndustrySearch) {
            tasks.push({ industry: brief.industry, location: searchLocation, maxCompanies: industryMaxResults });
            if (listedTasks.length) notes.push(`Brief → added to your industry rows: "${brief.industry}"`);
        } else {
            notes.push('Brief → industry ignored: Search by industry is switched off');
        }
    }

    const filtersOnly = hasAdvancedFilters({
        ...rawInput,
        searchLocation,
        searchStatus,
        searchIncorporatedFrom: incorporatedFrom,
        searchIncorporatedTo: incorporatedTo,
    });

    const { plan, unresolved } = buildSearchPlan({
        industry: enableIndustrySearch
            ? { tasks, defaultAmount: industryMaxResults, fullDetails: industryFullDetails, contactDetails: industryContactDetails }
            : undefined,
        name: enableNameSearch
            ? { entries: nameEntries, defaultAmount: nameMaxResults, fullDetails: nameFullDetails, contactDetails: nameContactDetails }
            : undefined,
        perKeyword: industryCodesPerKeyword,
        defaultLocation: searchLocation,
        filtersOnly,
    });

    // A sector list is a list of live prospects unless the user says otherwise.
    if (!searchStatus && !brief.statusExplicitlyAny && plan.some((item) => item.sicCode)) {
        searchStatus = 'active';
        runNotes.push('Note → Company status: active (assumed for a sector list — set Company status yourself to change it)');
    }

    const normalized: NormalizedInput = {
        ...rawInput,
        customerBriefNotes: [...brief.notes, ...notes],
        customerBriefApplied: briefApplied,
        runNotes,
        enableIndustrySearch,
        industrySearches: listedTasks,
        industryMaxResults,
        industryFullDetails,
        industryContactDetails,
        enableNameSearch,
        nameMaxResults,
        nameFullDetails,
        nameContactDetails,
        enableCompanyDetails,
        enableOfficers,
        enableFilingHistory,
        enableCharges,
        enableSignificantControl,
        enableScrapeByUrl,
        searchPlan: plan,
        searchKeywords: nameEntries,
        industryCodesPerKeyword,
        unresolvedIndustryKeywords: unresolved,
        searchLocation,
        searchStatus,
        searchIncorporatedFrom: incorporatedFrom,
        searchIncorporatedTo: incorporatedTo,
        searchDissolvedFrom: dissolvedFrom,
        searchDissolvedTo: dissolvedTo,
        companyNumbers,
        companyUrls,
        officersMaxPerCompany,
        officersActiveOnly: rawInput.officersActiveOnly === true,
        filingHistoryMaxPerCompany,
        chargesMaxPerCompany,
        significantControlMaxPerCompany,
        lookupContactDetails,
        scrapeUrls,
        webhookUrl: text(rawInput.webhookUrl),
        webhookFormat: rawInput.webhookFormat === 'slack' ? 'slack' : 'json',
        maxItems: 1,
    };

    // The run's ceiling is the sum of the enabled sections' own budgets — the
    // user controls volume entirely from the checkboxes and caps.
    const companies = resolveCompanyTargets(normalized).length;
    let maxItems = 0;
    maxItems += plan.reduce((total, item) => total + item.amount, 0);
    if (enableCompanyDetails) maxItems += companies;
    if (enableOfficers) maxItems += companies * officersMaxPerCompany;
    if (enableFilingHistory) maxItems += companies * filingHistoryMaxPerCompany;
    if (enableCharges) maxItems += companies * (chargesMaxPerCompany + 50);
    if (enableSignificantControl) maxItems += companies * significantControlMaxPerCompany;
    if (enableScrapeByUrl) maxItems += scrapeUrls.length;

    normalized.maxItems = clamp(maxItems || 1, 1, 100_000);
    return normalized;
}
