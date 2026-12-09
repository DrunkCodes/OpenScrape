import type {
    CompanyBranch,
    CompanyDetailsRecord,
    CompanySearchRecord,
    FilingRecord,
    IndustryCode,
    LeadDetails,
    OfficerRecord,
    OwnershipRecord,
    UrlScrapeRecord,
} from '../types.js';
import type {
    CompanyCard,
    CompanyProfile,
    ControlStatementEntry,
    FilingEntry,
    OfficerCard,
    OfficerPageProfile,
    StatementDetail,
} from './openCorporatesClient.js';
import { SITE, companyUrlFor, splitCompanyPath, statementsUrlFor } from './openCorporatesClient.js';

export const BASE_URL = SITE;

export function nowIso(): string {
    return new Date().toISOString();
}

export const EMPTY_LEAD_DETAILS: LeadDetails = {
    website: null,
    email: null,
    emails: [],
    phone: null,
    phones: [],
    socials: {},
};

/** A company identified by registry jurisdiction plus its number. */
export interface CompanyRef {
    jurisdictionCode: string;
    companyNumber: string;
}

/* ── Input parsing ────────────────────────────────────────── */

function stripTrailingNoise(companyNumber: string): string {
    return companyNumber.replace(/[/?#].*$/, '');
}

/**
 * Read a company out of a company link, a `jurisdiction/number` pair, or a
 * full company page address.
 */
export function companyRefFromInput(value: string): CompanyRef | null {
    const trimmed = value.trim();
    if (!trimmed) return null;

    const fromPath = splitCompanyPath(trimmed);
    if (fromPath.jurisdictionCode && fromPath.companyNumber) {
        return {
            jurisdictionCode: fromPath.jurisdictionCode,
            companyNumber: stripTrailingNoise(fromPath.companyNumber),
        };
    }

    const pair = trimmed.match(/^([a-z]{2}(?:_[a-z0-9]+)?)\s*[/|]\s*([A-Za-z0-9._-]{2,})$/i);
    if (pair) {
        return { jurisdictionCode: pair[1].toLowerCase(), companyNumber: pair[2] };
    }

    return null;
}

/** Person record id taken from an officer link. */
export function officerIdFromInput(value: string): string | null {
    const match = value.trim().match(/\/officers\/(\d+)/i);
    return match ? match[1] : null;
}

/** Ownership record id taken from a control-statement link. */
export function statementIdFromInput(value: string): string | null {
    const match = value.trim().match(/\/statements\/(\d+)/i);
    return match ? match[1] : null;
}

export function companyPageUrl(jurisdictionCode: string | null, companyNumber: string | null): string {
    return companyUrlFor(jurisdictionCode, companyNumber);
}

export function companyStatementsUrl(jurisdictionCode: string | null, companyNumber: string | null): string {
    return statementsUrlFor(jurisdictionCode, companyNumber);
}

/* ── Company Search ───────────────────────────────────────── */

export function mapSearchCard(card: CompanyCard, searchKeyword: string, position: number): CompanySearchRecord {
    const url = card.company_url ?? companyPageUrl(card.jurisdiction_code, card.company_number);
    return {
        featureType: 'company_search',
        scrapedAt: nowIso(),
        url,
        company_name: card.company_name,
        company_number: card.company_number,
        company_url: url,
        jurisdiction_code: card.jurisdiction_code,
        jurisdiction_name: card.jurisdiction_name,
        company_status: card.company_status,
        company_type: null,
        registered_address: card.registered_address,
        previous_names: card.previous_names,
        industry_codes: [],
        branches: [],
        officers_count: null,
        former_officers_count: null,
        ubo_count: null,
        filings_count: null,
        registry_attributes: {},
        detailsFetched: false,
        search_keyword: searchKeyword,
        position,
        ...EMPTY_LEAD_DETAILS,
    };
}

/** Merge the full public profile into the same search row (never a new row). */
export function mergeProfileIntoSearch(
    record: CompanySearchRecord,
    profile: CompanyProfile,
): CompanySearchRecord {
    return {
        ...record,
        url: profile.company_url ?? record.url,
        company_name: profile.company_name ?? record.company_name,
        company_number: profile.company_number ?? record.company_number,
        company_url: profile.company_url ?? record.company_url,
        jurisdiction_code: profile.jurisdiction_code ?? record.jurisdiction_code,
        jurisdiction_name: profile.jurisdiction_name ?? record.jurisdiction_name,
        company_status: profile.company_status ?? record.company_status,
        company_type: profile.company_type ?? record.company_type,
        registered_address: profile.registered_address ?? record.registered_address,
        previous_names: profile.previous_names.length ? profile.previous_names : record.previous_names,
        industry_codes: profile.industry_codes as IndustryCode[],
        branches: profile.branches as CompanyBranch[],
        officers_count: profile.officers_count,
        former_officers_count: profile.former_officers_count,
        ubo_count: profile.ubo_count,
        filings_count: profile.filings_count,
        registry_attributes: profile.registry_attributes,
        detailsFetched: true,
    };
}

export function mergeLeadDetailsIntoSearch(
    record: CompanySearchRecord,
    lead: LeadDetails,
): CompanySearchRecord {
    return { ...record, ...lead };
}

/* ── Company Details ──────────────────────────────────────── */

export function mapCompanyDetails(profile: CompanyProfile): CompanyDetailsRecord {
    const url = profile.company_url ?? companyPageUrl(profile.jurisdiction_code, profile.company_number);
    return {
        featureType: 'company_details',
        scrapedAt: nowIso(),
        url,
        company_name: profile.company_name,
        company_number: profile.company_number,
        company_url: url,
        jurisdiction_code: profile.jurisdiction_code,
        jurisdiction_name: profile.jurisdiction_name,
        company_status: profile.company_status,
        company_type: profile.company_type,
        registered_address: profile.registered_address,
        previous_names: profile.previous_names,
        industry_codes: profile.industry_codes,
        branches: profile.branches,
        officers_count: profile.officers_count,
        former_officers_count: profile.former_officers_count,
        ubo_count: profile.ubo_count,
        filings_count: profile.filings_count,
        registry_attributes: profile.registry_attributes,
        ...EMPTY_LEAD_DETAILS,
    };
}

export function mergeLeadDetailsIntoDetails(
    record: CompanyDetailsRecord,
    lead: LeadDetails,
): CompanyDetailsRecord {
    return { ...record, ...lead };
}

/* ── People & Officers ────────────────────────────────────── */

export function mapOfficer(officer: OfficerCard, searchKeyword: string, position: number): OfficerRecord {
    return {
        featureType: 'officers',
        scrapedAt: nowIso(),
        url: officer.officer_url ?? officer.company_url ?? SITE,
        officer_name: officer.officer_name,
        officer_url: officer.officer_url,
        officer_role: officer.officer_role,
        officer_status: officer.officer_status,
        company_name: officer.company_name,
        company_number: officer.company_number,
        company_url: officer.company_url,
        jurisdiction_code: officer.jurisdiction_code,
        jurisdiction_name: officer.jurisdiction_name,
        appointed_on: officer.appointed_on,
        resigned_on: officer.resigned_on,
        search_keyword: searchKeyword,
        position,
    };
}

/* ── Filings ──────────────────────────────────────────────── */

export interface CompanyIdentity {
    company_name: string | null;
    company_number: string | null;
    jurisdiction_code: string | null;
}

export function mapFiling(filing: FilingEntry, company: CompanyIdentity, position: number): FilingRecord {
    return {
        featureType: 'filings',
        scrapedAt: nowIso(),
        url: filing.filing_url ?? companyPageUrl(company.jurisdiction_code, company.company_number),
        company_name: company.company_name,
        company_number: company.company_number,
        jurisdiction_code: company.jurisdiction_code,
        filing_date: filing.filing_date,
        filing_title: filing.filing_title,
        filing_description: filing.filing_description,
        filing_url: filing.filing_url,
        position,
    };
}

/* ── Ownership & control ──────────────────────────────────── */

/** Owner named in the published sentence, used when no detail record is read. */
function ownerNameFromDescription(description: string | null): string | null {
    if (!description) return null;
    const match = description.match(/^(.*?)\s+(?:controls|is controlled by|has significant control)/i);
    return match ? match[1].trim() : null;
}

export function mapOwnership(
    statement: ControlStatementEntry,
    detail: StatementDetail | null,
    company: CompanyIdentity,
    position: number,
): OwnershipRecord {
    const primary = detail?.controlling_entities[0] ?? null;
    const mechanisms = detail
        ? detail.mechanisms.map((mechanism) => mechanism.mechanism).filter((name): name is string => Boolean(name))
        : statement.mechanisms;

    return {
        featureType: 'ownership',
        scrapedAt: nowIso(),
        url: statement.statement_url ?? companyPageUrl(company.jurisdiction_code, company.company_number),
        company_name: company.company_name,
        company_number: company.company_number,
        jurisdiction_code: company.jurisdiction_code,
        owner_name: primary?.name ?? ownerNameFromDescription(statement.description),
        owner_type: primary?.entity_type ?? null,
        owner_nationality: primary?.nationality ?? null,
        owner_country_of_residence: primary?.country_of_residence ?? null,
        owner_date_of_birth: primary?.date_of_birth ?? null,
        owner_address: primary?.address ?? null,
        control_level: detail?.control_level ?? null,
        control_mechanisms: mechanisms,
        mechanism_details: detail?.mechanisms ?? [],
        controlling_entities: detail?.controlling_entities ?? [],
        is_ultimate_beneficial_owner: detail?.is_ultimate_beneficial_owner ?? null,
        notified_on: detail?.notified_on ?? null,
        ceased_on: detail?.ceased_on ?? null,
        statement_url: statement.statement_url,
        position,
    };
}

/* ── Direct link collection ───────────────────────────────── */

export interface UrlScrapeInput {
    pageType: string;
    url: string;
    company?: CompanyProfile | null;
    officer?: OfficerPageProfile | null;
    detail?: StatementDetail | null;
}

export function mapUrlScrape(input: UrlScrapeInput): UrlScrapeRecord {
    const profile = input.company ?? null;
    const officer = input.officer ?? null;
    const detail = input.detail ?? null;
    const owner = detail?.controlling_entities[0] ?? null;

    return {
        featureType: 'scrape_by_url',
        scrapedAt: nowIso(),
        url: input.url,
        pageType: input.pageType,
        company_name: profile?.company_name ?? officer?.company_name ?? null,
        company_number: profile?.company_number ?? officer?.company_number ?? detail?.subject_company_number ?? null,
        company_url:
            profile?.company_url ??
            officer?.company_url ??
            companyPageUrl(detail?.subject_jurisdiction_code ?? null, detail?.subject_company_number ?? null),
        jurisdiction_code: profile?.jurisdiction_code ?? officer?.jurisdiction_code ?? detail?.subject_jurisdiction_code ?? null,
        jurisdiction_name: profile?.jurisdiction_name ?? officer?.jurisdiction_name ?? null,
        company_status: profile?.company_status ?? null,
        company_type: profile?.company_type ?? null,
        registered_address: profile?.registered_address ?? null,
        previous_names: profile?.previous_names ?? [],
        industry_codes: profile?.industry_codes ?? [],
        branches: profile?.branches ?? [],
        officer_name: officer?.officer_name ?? null,
        officer_url: officer?.officer_url ?? null,
        officer_role: officer?.officer_role ?? null,
        owner_name: owner?.name ?? null,
        control_mechanisms:
            detail?.mechanisms.map((mechanism) => mechanism.mechanism).filter((name): name is string => Boolean(name)) ??
            [],
    };
}
