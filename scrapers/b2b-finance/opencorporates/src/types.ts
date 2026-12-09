export type FeatureType =
    | 'company_search'
    | 'company_details'
    | 'officers'
    | 'filings'
    | 'ownership'
    | 'scrape_by_url';

export type WebhookFormat = 'json' | 'slack';

/** Active-only, inactive-only, or both. Applied by the source, never by us. */
export type StatusFilter = 'all' | 'active' | 'inactive';

/** Result ordering offered for company searches. */
export type CompanySort = 'name' | 'oldest' | 'newest';

export interface ProxyConfigurationInput {
    useApifyProxy?: boolean;
    apifyProxyGroups?: string[];
    apifyProxyCountry?: string;
    proxyUrls?: string[];
}

export interface ActorInput {
    /* ── Company Search (primary discovery) ─────────────────── */
    enableCompanySearch?: boolean;
    searchKeywords?: string[];
    searchMaxResults?: number;
    searchFetchFullDetails?: boolean;

    /* ── Search filters — only applied when set ─────────────── */
    searchJurisdiction?: string;
    searchCompanyType?: string;
    searchStatus?: StatusFilter;
    searchSort?: CompanySort;

    /* ── People & Officers search ───────────────────────────── */
    enableOfficerSearch?: boolean;
    officerKeywords?: string[];
    officerMaxResults?: number;
    officerJurisdiction?: string;
    officerStatus?: StatusFilter;

    /* ── Company-level features (share the same company list) ── */
    enableCompanyDetails?: boolean;
    companyRefs?: string[];

    enableFilings?: boolean;
    filingsMaxPerCompany?: number;

    enableOwnership?: boolean;
    ownershipMaxPerCompany?: number;

    /* ── Additive contact enrichment ─────────────────────────── */
    enableLeadDetails?: boolean;

    /* ── Direct link collection ──────────────────────────────── */
    enableScrapeByUrl?: boolean;
    scrapeUrls?: string[];

    /* ── Shared delivery / connection ────────────────────────── */
    webhookUrl?: string;
    webhookFormat?: WebhookFormat;
    proxyConfiguration?: ProxyConfigurationInput;
}

export interface NormalizedInput extends ActorInput {
    enableCompanySearch: boolean;
    searchKeywords: string[];
    searchMaxResults: number;
    searchFetchFullDetails: boolean;
    searchJurisdiction: string;
    searchCompanyType: string;
    searchStatus: StatusFilter;
    searchSort: CompanySort;

    enableOfficerSearch: boolean;
    officerKeywords: string[];
    officerMaxResults: number;
    officerJurisdiction: string;
    officerStatus: StatusFilter;

    enableCompanyDetails: boolean;
    companyRefs: string[];

    enableFilings: boolean;
    filingsMaxPerCompany: number;

    enableOwnership: boolean;
    ownershipMaxPerCompany: number;

    enableLeadDetails: boolean;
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

/* ── Shared row shapes ────────────────────────────────────── */

export interface LeadDetails {
    website: string | null;
    email: string | null;
    emails: string[];
    phone: string | null;
    phones: string[];
    socials: Record<string, string>;
}

export interface IndustryCode {
    code: string | null;
    description: string | null;
    scheme: string | null;
}

export interface CompanyBranch {
    company_name: string | null;
    company_number: string | null;
    jurisdiction_code: string | null;
    jurisdiction_name: string | null;
    company_url: string | null;
}

export interface BaseRecord {
    featureType: FeatureType;
    scrapedAt: string;
    /** Public page this row was built from. */
    url: string;
}

/** Public company facts shared by search, details, and direct-link rows. */
export interface CompanyProfileFields extends LeadDetails {
    company_name: string | null;
    company_number: string | null;
    company_url: string | null;
    jurisdiction_code: string | null;
    jurisdiction_name: string | null;
    company_status: string | null;
    company_type: string | null;
    registered_address: string | null;
    previous_names: string[];
    industry_codes: IndustryCode[];
    branches: CompanyBranch[];
    officers_count: number | null;
    former_officers_count: number | null;
    ubo_count: number | null;
    filings_count: number | null;
    registry_attributes: Record<string, string>;
}

/* ── Company Search ───────────────────────────────────────── */

export interface CompanySearchRecord extends BaseRecord, CompanyProfileFields {
    featureType: 'company_search';
    /** True when the full public profile was merged into this same row. */
    detailsFetched: boolean;
    search_keyword: string;
    position: number;
}

/* ── Company Details ──────────────────────────────────────── */

export interface CompanyDetailsRecord extends BaseRecord, CompanyProfileFields {
    featureType: 'company_details';
}

/* ── People & Officers ────────────────────────────────────── */

export interface OfficerRecord extends BaseRecord {
    featureType: 'officers';
    officer_name: string | null;
    officer_url: string | null;
    officer_role: string | null;
    officer_status: string | null;
    company_name: string | null;
    company_number: string | null;
    company_url: string | null;
    jurisdiction_code: string | null;
    jurisdiction_name: string | null;
    appointed_on: string | null;
    resigned_on: string | null;
    search_keyword: string;
    position: number;
}

/* ── Filings ──────────────────────────────────────────────── */

export interface FilingRecord extends BaseRecord {
    featureType: 'filings';
    company_name: string | null;
    company_number: string | null;
    jurisdiction_code: string | null;
    filing_date: string | null;
    filing_title: string | null;
    filing_description: string | null;
    filing_url: string | null;
    position: number;
}

/* ── Ownership & control ──────────────────────────────────── */

export interface ControlMechanism {
    mechanism: string | null;
    percentage_min: number | null;
    percentage_max: number | null;
    description: string | null;
}

export interface ControllingEntity {
    name: string | null;
    entity_type: string | null;
    jurisdiction: string | null;
    company_number: string | null;
    company_type: string | null;
    nationality: string | null;
    country_of_residence: string | null;
    date_of_birth: string | null;
    address: string | null;
}

export interface OwnershipRecord extends BaseRecord {
    featureType: 'ownership';
    company_name: string | null;
    company_number: string | null;
    jurisdiction_code: string | null;
    owner_name: string | null;
    owner_type: string | null;
    owner_nationality: string | null;
    owner_country_of_residence: string | null;
    owner_date_of_birth: string | null;
    owner_address: string | null;
    control_level: string | null;
    control_mechanisms: string[];
    mechanism_details: ControlMechanism[];
    controlling_entities: ControllingEntity[];
    is_ultimate_beneficial_owner: boolean | null;
    notified_on: string | null;
    ceased_on: string | null;
    statement_url: string | null;
    position: number;
}

/* ── Direct link collection ───────────────────────────────── */

export interface UrlScrapeRecord extends BaseRecord {
    featureType: 'scrape_by_url';
    pageType: string;
    company_name: string | null;
    company_number: string | null;
    company_url: string | null;
    jurisdiction_code: string | null;
    jurisdiction_name: string | null;
    company_status: string | null;
    company_type: string | null;
    registered_address: string | null;
    previous_names: string[];
    industry_codes: IndustryCode[];
    branches: CompanyBranch[];
    officer_name: string | null;
    officer_url: string | null;
    officer_role: string | null;
    owner_name: string | null;
    control_mechanisms: string[];
}

export type DatasetRecord =
    | CompanySearchRecord
    | CompanyDetailsRecord
    | OfficerRecord
    | FilingRecord
    | OwnershipRecord
    | UrlScrapeRecord;
