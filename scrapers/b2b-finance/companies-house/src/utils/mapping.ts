import type {
    AccountingDates,
    ChargeRecord,
    CompanyDetailsRecord,
    CompanySearchRecord,
    ConfirmationStatementDates,
    FilingHistoryRecord,
    InsolvencyRecord,
    LeadDetails,
    OfficerRecord,
    PreviousName,
    SignificantControlRecord,
    UrlScrapeRecord,
} from '../types.js';
import type {
    ChargeEntry,
    ChargesResult,
    CompanyCard,
    CompanyProfile,
    FilingEntry,
    InsolvencyCase,
    OfficerEntry,
    OwnershipEntry,
} from './companiesHouseClient.js';

export const BASE_URL = 'https://find-and-update.company-information.service.gov.uk';

export function nowIso(): string {
    return new Date().toISOString();
}

export function s(value: unknown): string | null {
    return typeof value === 'string' && value.trim() ? value.trim() : null;
}

export function parseNumber(value: unknown): number | null {
    if (value === null || value === undefined || value === '') return null;
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    const parsed = Number.parseFloat(String(value).replace(/[^0-9.\-]/g, ''));
    return Number.isFinite(parsed) ? parsed : null;
}

/** Pull a four-digit year out of a published date like "27 November 1947". */
export function parseYear(value: string | null): number | null {
    if (!value) return null;
    const match = value.match(/\b(1[5-9]\d{2}|20\d{2})\b/);
    return match ? Number.parseInt(match[1], 10) : null;
}

export function companyUrl(companyNumber: string | null): string {
    return companyNumber ? `${BASE_URL}/company/${companyNumber}` : BASE_URL;
}

export const EMPTY_LEAD_DETAILS: LeadDetails = {
    website: null,
    email: null,
    emails: [],
    phone: null,
    phones: [],
    socials: {},
};

const EMPTY_ACCOUNTS: AccountingDates = {
    next_made_up_to: null,
    next_due: null,
    last_made_up_to: null,
};

const EMPTY_CONFIRMATION_STATEMENT: ConfirmationStatementDates = {
    next_statement_date: null,
    next_due: null,
    last_statement_date: null,
};

/** Company identity repeated across the company-level features. */
interface CompanyRef {
    company_number: string | null;
    company_name: string | null;
}

/* ── Company Search ───────────────────────────────────────── */

export function mapSearchCard(
    card: CompanyCard,
    searchKeyword: string,
    position: number,
): CompanySearchRecord {
    const url = companyUrl(card.company_number);
    return {
        featureType: 'company_search',
        scrapedAt: nowIso(),
        url,
        company_number: card.company_number,
        company_name: card.company_name,
        company_url: url,
        company_status: card.company_status,
        company_type: card.company_type,
        incorporated_on: card.incorporated_on,
        incorporated_year: parseYear(card.incorporated_on),
        registered_office_address: card.registered_office_address,
        country_of_registration: card.country_of_registration,
        sic_codes: card.sic_codes,
        nature_of_business: [],
        accounts: { ...EMPTY_ACCOUNTS },
        confirmation_statement: { ...EMPTY_CONFIRMATION_STATEMENT },
        previous_names: card.previous_names,
        has_charges: null,
        has_insolvency: null,
        has_ownership: null,
        search_keyword: searchKeyword,
        position,
        detailsFetched: false,
        leadDetailsFetched: false,
        website: null,
        email: null,
        emails: [],
        phone: null,
        phones: [],
        socials: null,
    };
}

/** Merge a full registered profile into the same search row (no second row). */
export function mergeProfileIntoSearch(
    record: CompanySearchRecord,
    profile: CompanyProfile,
): CompanySearchRecord {
    return {
        ...record,
        company_name: profile.company_name ?? record.company_name,
        company_status: profile.company_status ?? record.company_status,
        company_type: profile.company_type ?? record.company_type,
        incorporated_on: profile.incorporated_on ?? record.incorporated_on,
        incorporated_year: parseYear(profile.incorporated_on ?? record.incorporated_on),
        registered_office_address: profile.registered_office_address ?? record.registered_office_address,
        country_of_registration: profile.country_of_registration ?? record.country_of_registration,
        sic_codes: profile.sic_codes.length ? profile.sic_codes : record.sic_codes,
        nature_of_business: profile.nature_of_business,
        accounts: profile.accounts,
        confirmation_statement: profile.confirmation_statement,
        previous_names: profile.previous_name_periods.length
            ? profile.previous_name_periods
            : record.previous_names,
        has_charges: profile.has_charges,
        has_insolvency: profile.has_insolvency,
        has_ownership: profile.has_ownership,
        detailsFetched: true,
    };
}

export function mergeLeadDetailsIntoSearch(
    record: CompanySearchRecord,
    lead: LeadDetails,
): CompanySearchRecord {
    return {
        ...record,
        leadDetailsFetched: true,
        website: lead.website,
        email: lead.email,
        emails: lead.emails,
        phone: lead.phone,
        phones: lead.phones,
        socials: Object.keys(lead.socials).length ? lead.socials : null,
    };
}

/* ── Company Details ──────────────────────────────────────── */

export function mapCompanyDetails(profile: CompanyProfile): CompanyDetailsRecord {
    const url = companyUrl(profile.company_number);
    return {
        featureType: 'company_details',
        scrapedAt: nowIso(),
        url,
        company_number: profile.company_number,
        company_name: profile.company_name,
        company_url: url,
        company_status: profile.company_status,
        company_type: profile.company_type,
        incorporated_on: profile.incorporated_on,
        incorporated_year: parseYear(profile.incorporated_on),
        registered_office_address: profile.registered_office_address,
        country_of_registration: profile.country_of_registration,
        sic_codes: profile.sic_codes,
        nature_of_business: profile.nature_of_business,
        accounts: profile.accounts,
        confirmation_statement: profile.confirmation_statement,
        previous_names: profile.previous_name_periods,
        has_charges: profile.has_charges,
        has_insolvency: profile.has_insolvency,
        has_ownership: profile.has_ownership,
        leadDetailsFetched: false,
        website: null,
        email: null,
        emails: [],
        phone: null,
        phones: [],
        socials: null,
    };
}

export function mergeLeadDetailsIntoDetails(
    record: CompanyDetailsRecord,
    lead: LeadDetails,
): CompanyDetailsRecord {
    return {
        ...record,
        leadDetailsFetched: true,
        website: lead.website,
        email: lead.email,
        emails: lead.emails,
        phone: lead.phone,
        phones: lead.phones,
        socials: Object.keys(lead.socials).length ? lead.socials : null,
    };
}

/* ── Officers ─────────────────────────────────────────────── */

export function mapOfficer(officer: OfficerEntry, company: CompanyRef, position: number): OfficerRecord {
    return {
        featureType: 'officers',
        scrapedAt: nowIso(),
        url: companyUrl(company.company_number),
        company_number: company.company_number,
        company_name: company.company_name,
        officer_id: officer.officer_id,
        officer_name: officer.officer_name,
        officer_role: officer.officer_role,
        officer_status: officer.officer_status ?? (officer.resigned_on ? 'Resigned' : null),
        officer_link: officer.officer_link,
        appointed_on: officer.appointed_on,
        resigned_on: officer.resigned_on,
        appointed_before: officer.appointed_before,
        nationality: officer.nationality,
        country_of_residence: officer.country_of_residence,
        occupation: officer.occupation,
        date_of_birth: officer.date_of_birth,
        correspondence_address: officer.correspondence_address,
        position,
    };
}

/* ── Filing history ───────────────────────────────────────── */

export function mapFiling(filing: FilingEntry, company: CompanyRef, position: number): FilingHistoryRecord {
    return {
        featureType: 'filing_history',
        scrapedAt: nowIso(),
        url: companyUrl(company.company_number),
        company_number: company.company_number,
        company_name: company.company_name,
        filing_date: filing.filing_date,
        filing_type: filing.filing_type,
        filing_description: filing.filing_description,
        filing_annotations: filing.filing_annotations,
        filing_link: filing.filing_link,
        filing_pages: filing.filing_pages,
        position,
    };
}

/* ── Charges ──────────────────────────────────────────────── */

export function mapCharge(
    charge: ChargeEntry,
    totals: ChargesResult,
    company: CompanyRef,
    position: number,
): ChargeRecord {
    return {
        featureType: 'charges',
        scrapedAt: nowIso(),
        url: companyUrl(company.company_number),
        company_number: company.company_number,
        company_name: company.company_name,
        charge_code: charge.charge_code,
        charge_link: charge.charge_link,
        charge_created_on: charge.charge_created_on,
        charge_delivered_on: charge.charge_delivered_on,
        charge_status: charge.charge_status,
        charge_description: charge.charge_description,
        persons_entitled: charge.persons_entitled,
        total_charges: totals.total,
        charges_outstanding: totals.outstanding,
        charges_satisfied: totals.satisfied,
        charges_part_satisfied: totals.partSatisfied,
        position,
    };
}

/* ── Insolvency ───────────────────────────────────────────── */

export function mapInsolvencyCase(
    insolvencyCase: InsolvencyCase,
    company: CompanyRef,
    position: number,
): InsolvencyRecord {
    return {
        featureType: 'insolvency',
        scrapedAt: nowIso(),
        url: companyUrl(company.company_number),
        company_number: company.company_number,
        company_name: company.company_name,
        case_number: insolvencyCase.case_number,
        case_type: insolvencyCase.case_type,
        commencement_of_winding_up: insolvencyCase.commencement_of_winding_up,
        dissolved_on: insolvencyCase.dissolved_on,
        practitioners: insolvencyCase.practitioners,
        position,
    };
}

/* ── Ownership ────────────────────────────────────────────── */

export function mapOwnership(
    owner: OwnershipEntry,
    company: CompanyRef,
    position: number,
    totalOwners: number | null,
): SignificantControlRecord {
    return {
        featureType: 'significant_control',
        scrapedAt: nowIso(),
        url: companyUrl(company.company_number),
        company_number: company.company_number,
        company_name: company.company_name,
        owner_name: owner.owner_name,
        owner_kind: owner.owner_kind,
        owner_status: owner.owner_status,
        natures_of_control: owner.natures_of_control,
        notified_on: owner.notified_on,
        ceased_on: owner.ceased_on,
        nationality: owner.nationality,
        country_of_residence: owner.country_of_residence,
        date_of_birth: owner.date_of_birth,
        legal_form: owner.legal_form,
        legal_authority: owner.legal_authority,
        place_registered: owner.place_registered,
        registration_number: owner.registration_number,
        correspondence_address: owner.correspondence_address,
        statement: owner.statement,
        total_owners: totalOwners,
        position,
    };
}

/* ── Direct link collection ───────────────────────────────── */

export function mapUrlScrape(profile: CompanyProfile, url: string): UrlScrapeRecord {
    return {
        featureType: 'scrape_by_url',
        scrapedAt: nowIso(),
        url,
        pageType: 'company',
        company_number: profile.company_number,
        company_name: profile.company_name,
        company_status: profile.company_status,
        company_type: profile.company_type,
        incorporated_on: profile.incorporated_on,
        registered_office_address: profile.registered_office_address,
        sic_codes: profile.sic_codes,
        previous_names: profile.previous_name_periods as PreviousName[],
    };
}

/**
 * True for values shaped like a UK company number: 8 digits, or a two-letter
 * jurisdiction prefix plus digits (SC012298, NI024553, OC341234).
 */
export function looksLikeCompanyNumber(value: string): boolean {
    return /^(?:[A-Za-z]{2})?\d{6,8}(?:[A-Za-z]{2})?$/.test(value.trim().replace(/\s+/g, ''));
}

/** Reads a company number out of a company link or a bare company number. */
export function companyNumberFromInput(value: string): string | null {
    const trimmed = value.trim();
    if (!trimmed) return null;

    const fromLink = trimmed.match(/\/company\/([A-Za-z0-9]{4,12})/i);
    if (fromLink) return fromLink[1].toUpperCase();

    const compact = trimmed.replace(/\s+/g, '').replace(/^#/, '');
    if (looksLikeCompanyNumber(compact)) return compact.toUpperCase();
    return null;
}

/** Map a full registered profile into a Company Search row (already enriched). */
export function mapProfileAsSearchCard(
    profile: CompanyProfile,
    searchKeyword: string,
    position: number,
): CompanySearchRecord {
    return mergeProfileIntoSearch(mapSearchCard(profile, searchKeyword, position), profile);
}
