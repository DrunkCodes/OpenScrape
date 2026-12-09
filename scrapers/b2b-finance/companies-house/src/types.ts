export type FeatureType =
    | 'company_search'
    | 'company_details'
    | 'officers'
    | 'filing_history'
    | 'charges'
    | 'insolvency'
    | 'significant_control'
    | 'scrape_by_url';

export type WebhookFormat = 'json' | 'slack';

export interface ProxyConfigurationInput {
    useApifyProxy?: boolean;
    apifyProxyGroups?: string[];
    apifyProxyCountry?: string;
    proxyUrls?: string[];
}

/** One row of the "Search by industry" list. */
export interface IndustrySearchTask {
    /** Plain-English industry, a ready-made sector, or an industry code. */
    industry?: string;
    /** City, region, or part of the registered office address. */
    location?: string;
    /** Row cap for this row of the list — falls back to `industryMaxResults`. */
    maxCompanies?: number;
}

/**
 * One fully-resolved search. Every discovery path ends up here, so the search
 * feature never has to reason about keywords, sectors, and filters at once.
 */
export interface SearchPlanItem {
    /** Shown in the run log and stored on each row as `search_keyword`. */
    label: string;
    /** Company-name entry, or '' for an industry-only search. */
    keyword: string;
    /** Resolved industry code, or null when no industry is involved. */
    sicCode: string | null;
    /** Registered office location for this search only. */
    location: string;
    /** Row cap for this search. */
    amount: number;
    /** Collect the full company profile as part of this search. */
    fullDetails: boolean;
    /** Collect contact details as part of this search. */
    contactDetails: boolean;
}

export interface ActorInput {
    /* ── The one-sentence shortcut ──────────────────────────── */
    customerBrief?: string;

    /* ── Search by industry (primary discovery) ─────────────── */
    enableIndustrySearch?: boolean;
    industrySearches?: IndustrySearchTask[];
    industryMaxResults?: number;
    industryFullDetails?: boolean;
    industryContactDetails?: boolean;

    /* Industry discovery — plain English in, industry codes out. */
    industryCodesPerKeyword?: number;

    /* ── Search by company name ─────────────────────────────── */
    enableNameSearch?: boolean;
    searchKeywords?: string[];
    nameMaxResults?: number;
    nameFullDetails?: boolean;
    nameContactDetails?: boolean;

    /** Accepted from older saved inputs — use `industryMaxResults` / `nameMaxResults`. */
    searchMaxResults?: number;

    /* Advanced filters — only applied when set. */
    searchLocation?: string;
    searchStatus?: string;
    searchCompanyType?: string;
    searchNameExcludes?: string;
    searchIncorporatedFrom?: string;
    searchIncorporatedTo?: string;
    searchDissolvedFrom?: string;
    searchDissolvedTo?: string;

    /* ── Company-level features (share the same company list) ── */
    enableCompanyDetails?: boolean;
    companyNumbers?: string[];
    companyUrls?: string[];

    enableOfficers?: boolean;
    officersMaxPerCompany?: number;
    officersActiveOnly?: boolean;

    enableFilingHistory?: boolean;
    filingHistoryMaxPerCompany?: number;

    enableCharges?: boolean;
    chargesMaxPerCompany?: number;

    enableSignificantControl?: boolean;
    significantControlMaxPerCompany?: number;

    /* ── Additive contact enrichment for the looked-up companies ── */
    lookupContactDetails?: boolean;

    /* ── Direct link collection ──────────────────────────────── */
    enableScrapeByUrl?: boolean;
    scrapeUrls?: string[];

    /** Set during normalization — industry entries nothing could describe. */
    unresolvedIndustryKeywords?: string[];
    /** Set during normalization — every search to run, with its own location and cap. */
    searchPlan?: SearchPlanItem[];

    /* ── Shared delivery / connection ────────────────────────── */
    webhookUrl?: string;
    webhookFormat?: WebhookFormat;
    proxyConfiguration?: ProxyConfigurationInput;
}

export interface NormalizedInput extends ActorInput {
    enableIndustrySearch: boolean;
    industrySearches: IndustrySearchTask[];
    industryMaxResults: number;
    industryFullDetails: boolean;
    industryContactDetails: boolean;
    enableNameSearch: boolean;
    searchKeywords: string[];
    nameMaxResults: number;
    nameFullDetails: boolean;
    nameContactDetails: boolean;
    /** Every search to run, in order, with its own location and cap. */
    searchPlan: SearchPlanItem[];
    /** What the one-sentence brief was understood to mean. */
    customerBriefNotes: string[];
    /** True when a brief was supplied and understood. */
    customerBriefApplied: boolean;
    /** Decisions worth stating on every run, brief or not. */
    runNotes: string[];
    industryCodesPerKeyword: number;
    /** Industry entries that nothing in the published reference described. */
    unresolvedIndustryKeywords: string[];
    companyNumbers: string[];
    companyUrls: string[];
    enableCompanyDetails: boolean;
    enableOfficers: boolean;
    officersMaxPerCompany: number;
    officersActiveOnly: boolean;
    enableFilingHistory: boolean;
    filingHistoryMaxPerCompany: number;
    enableCharges: boolean;
    chargesMaxPerCompany: number;
    enableSignificantControl: boolean;
    significantControlMaxPerCompany: number;
    lookupContactDetails: boolean;
    enableScrapeByUrl: boolean;
    scrapeUrls: string[];
    webhookFormat: WebhookFormat;
    /** Safety ceiling derived from the per-section caps. */
    maxItems: number;
}

export interface RunLogger {
    info: (message: string) => void;
    warning: (message: string) => void;
    error: (message: string) => void;
}

export interface PaywallInfo {
    detected: boolean;
    isPaying: boolean;
    pricingTier: string | null;
    limited: boolean;
    blocked: boolean;
    freeTierMaxItems: number | null;
}

export interface RunActorResult {
    totalPushed: number;
    spendingLimitReached: boolean;
    paywall: PaywallInfo;
}

export interface RunContext {
    pushData: (record: DatasetRecord, dedupeKey?: string) => Promise<boolean>;
    log: RunLogger;
}

export interface BaseRecord {
    featureType: FeatureType;
    scrapedAt: string;
    url: string;
}

/* ── Shared building blocks ───────────────────────────────── */

export interface SicEntry {
    code: string | null;
    description: string | null;
}

export interface PreviousName {
    name: string | null;
    period: string | null;
}

export interface AccountingDates {
    next_made_up_to: string | null;
    next_due: string | null;
    last_made_up_to: string | null;
}

export interface ConfirmationStatementDates {
    next_statement_date: string | null;
    next_due: string | null;
    last_statement_date: string | null;
}

/** Publicly available contact details — additive only, never a filter. */
export interface LeadDetails {
    website: string | null;
    email: string | null;
    emails: string[];
    phone: string | null;
    phones: string[];
    socials: Record<string, string>;
}

/* ── Company Search card, enriched in place ───────────────── */

export interface CompanySearchRecord extends BaseRecord {
    featureType: 'company_search';
    company_number: string | null;
    company_name: string | null;
    company_url: string | null;
    company_status: string | null;
    company_type: string | null;
    incorporated_on: string | null;
    incorporated_year: number | null;
    registered_office_address: string | null;
    country_of_registration: string | null;
    sic_codes: string[];
    nature_of_business: SicEntry[];
    accounts: AccountingDates | null;
    confirmation_statement: ConfirmationStatementDates | null;
    previous_names: PreviousName[];
    has_charges: boolean | null;
    has_insolvency: boolean | null;
    has_ownership: boolean | null;
    search_keyword: string | null;
    position: number;
    detailsFetched: boolean;
    leadDetailsFetched: boolean;
    website: string | null;
    email: string | null;
    emails: string[];
    phone: string | null;
    phones: string[];
    socials: Record<string, string> | null;
}

export interface CompanyDetailsRecord extends BaseRecord {
    featureType: 'company_details';
    company_number: string | null;
    company_name: string | null;
    company_url: string | null;
    company_status: string | null;
    company_type: string | null;
    incorporated_on: string | null;
    incorporated_year: number | null;
    registered_office_address: string | null;
    country_of_registration: string | null;
    sic_codes: string[];
    nature_of_business: SicEntry[];
    accounts: AccountingDates | null;
    confirmation_statement: ConfirmationStatementDates | null;
    previous_names: PreviousName[];
    has_charges: boolean | null;
    has_insolvency: boolean | null;
    has_ownership: boolean | null;
    leadDetailsFetched: boolean;
    website: string | null;
    email: string | null;
    emails: string[];
    phone: string | null;
    phones: string[];
    socials: Record<string, string> | null;
}

/* ── Officers ─────────────────────────────────────────────── */

export interface OfficerRecord extends BaseRecord {
    featureType: 'officers';
    company_number: string | null;
    company_name: string | null;
    officer_id: string | null;
    officer_name: string | null;
    officer_role: string | null;
    officer_status: string | null;
    officer_link: string | null;
    appointed_on: string | null;
    resigned_on: string | null;
    appointed_before: boolean;
    nationality: string | null;
    country_of_residence: string | null;
    occupation: string | null;
    date_of_birth: string | null;
    correspondence_address: string | null;
    position: number;
}

/* ── Filing history ───────────────────────────────────────── */

export interface FilingHistoryRecord extends BaseRecord {
    featureType: 'filing_history';
    company_number: string | null;
    company_name: string | null;
    filing_date: string | null;
    filing_type: string | null;
    filing_description: string | null;
    filing_annotations: string[];
    filing_link: string | null;
    filing_pages: number | null;
    position: number;
}

/* ── Charges ──────────────────────────────────────────────── */

export interface ChargeRecord extends BaseRecord {
    featureType: 'charges';
    company_number: string | null;
    company_name: string | null;
    charge_code: string | null;
    charge_link: string | null;
    charge_created_on: string | null;
    charge_delivered_on: string | null;
    charge_status: string | null;
    charge_description: string | null;
    persons_entitled: string[];
    total_charges: number | null;
    charges_outstanding: number | null;
    charges_satisfied: number | null;
    charges_part_satisfied: number | null;
    position: number;
}

/* ── Insolvency ───────────────────────────────────────────── */

export interface InsolvencyPractitioner {
    role: string | null;
    name: string | null;
    address: string | null;
    appointed_on: string | null;
    ceased_to_act_on: string | null;
}

export interface InsolvencyRecord extends BaseRecord {
    featureType: 'insolvency';
    company_number: string | null;
    company_name: string | null;
    case_number: string | null;
    case_type: string | null;
    commencement_of_winding_up: string | null;
    dissolved_on: string | null;
    practitioners: InsolvencyPractitioner[];
    position: number;
}

/* ── Ownership (persons with significant control) ─────────── */

export interface SignificantControlRecord extends BaseRecord {
    featureType: 'significant_control';
    company_number: string | null;
    company_name: string | null;
    owner_name: string | null;
    owner_kind: string | null;
    owner_status: string | null;
    natures_of_control: string[];
    notified_on: string | null;
    ceased_on: string | null;
    nationality: string | null;
    country_of_residence: string | null;
    date_of_birth: string | null;
    legal_form: string | null;
    legal_authority: string | null;
    place_registered: string | null;
    registration_number: string | null;
    correspondence_address: string | null;
    statement: string | null;
    total_owners: number | null;
    position: number;
}

/* ── Direct link collection ───────────────────────────────── */

export interface UrlScrapeRecord extends BaseRecord {
    featureType: 'scrape_by_url';
    pageType: string;
    company_number: string | null;
    company_name: string | null;
    company_status: string | null;
    company_type: string | null;
    incorporated_on: string | null;
    registered_office_address: string | null;
    sic_codes: string[];
    previous_names: PreviousName[];
}

export type DatasetRecord =
    | CompanySearchRecord
    | CompanyDetailsRecord
    | OfficerRecord
    | FilingHistoryRecord
    | ChargeRecord
    | InsolvencyRecord
    | SignificantControlRecord
    | UrlScrapeRecord;
