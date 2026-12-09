export type WebhookFormat = 'json' | 'slack';

export type SearchSort = 'relevance';

export interface ProxyConfigurationInput {
    useApifyProxy?: boolean;
    apifyProxyGroups?: string[];
    apifyProxyCountry?: string;
    proxyUrls?: string[];
}

export interface SearchTaskInput {
    /** What the supplier makes or does, e.g. "adhesive tape", "cnc machining". */
    what?: string;
    /** Optional Europages market filter, e.g. "Germany", "FR", "united kingdom". */
    country?: string;
    maxResults?: number;
}

export interface ActorInput {
    // Supplier search
    enableSearch?: boolean;
    searchTasks?: SearchTaskInput[];
    maxResultsPerTask?: number;
    maxPagesPerTask?: number;

    // Company details
    enableCompanyDetails?: boolean;
    companyIds?: string[];
    companyUrls?: string[];

    // Scrape by URL
    enableScrapeByUrl?: boolean;
    scrapeUrls?: string[];

    // Lead details
    enableLeadDetails?: boolean;
    maxProductsPerCompany?: number;

    // Global
    maxItems?: number;
    delayBetweenRequestsMs?: number;
    concurrency?: number;
    webhookUrl?: string;
    webhookFormat?: WebhookFormat;
    proxyConfiguration?: ProxyConfigurationInput;
}

export interface NormalizedSearchTask {
    taskIndex: number;
    label: string;
    what: string;
    country: string | null;
    countrySlug: string | null;
    maxResults: number;
}

export interface NormalizedInput
    extends Omit<ActorInput, 'webhookUrl' | 'webhookFormat' | 'maxPagesPerTask' | 'searchTasks'> {
    enableSearch: boolean;
    searchTasks: NormalizedSearchTask[];
    maxResultsPerTask: number;
    maxPagesPerTask: number | null;
    enableCompanyDetails: boolean;
    companyIds: string[];
    companyUrls: string[];
    enableScrapeByUrl: boolean;
    scrapeUrls: string[];
    enableLeadDetails: boolean;
    maxProductsPerCompany: number;
    maxItems: number;
    delayBetweenRequestsMs: number;
    concurrency: number;
    webhookUrl: string;
    webhookFormat: WebhookFormat;
}

export interface GeoPoint {
    lat: number;
    lng: number;
}

export type FeatureType = 'search' | 'company_details' | 'scrape_by_url';

/** Fields every company-shaped row carries. */
export interface CompanyFields {
    /** Company name — required by the dataset schema on every row. */
    name: string;
    companyId: string | null;
    companyUrl: string | null;
    country: string | null;
    countryCode: string | null;
    city: string | null;
    street: string | null;
    postalCode: string | null;
    location: string | null;
    geo: GeoPoint | null;
    phone: string | null;
    phones: string[];
    website: string | null;
    emails: string[];
    socials: Record<string, string>;
    /** Manufacturer/Producer, Distributor, Service provider, Wholesaler … */
    supplierTypes: string[];
    /** How far this supplier delivers, e.g. "Worldwide", "Europe". */
    distributionArea: string | null;
    foundingYear: number | null;
    employeeCount: string | null;
    /** Product categories the company publishes. */
    categories: string[];
    /** Named products in the company's portfolio (capped). */
    products: string[];
    productCount: number | null;
    description: string | null;
    logoUrl: string | null;
    imageUrl: string | null;
    hasWebsite: boolean;
    leadDetails: boolean;
    detailsFetched: boolean;
    scrapedAt: string;
}

export interface CompanyRecord extends CompanyFields {
    featureType: 'search';
    searchTerm: string;
    searchCountry: string | null;
    searchTaskIndex: number;
    searchTaskLabel: string;
    position: number;
    totalAvailable: number | null;
}

export interface CompanyDetailsRecord extends CompanyFields {
    featureType: 'company_details';
    requested: string;
    found: boolean;
}

export interface UrlScrapeRecord extends CompanyFields {
    featureType: 'scrape_by_url';
    url: string;
    pageType: 'company' | 'search';
    data: Record<string, unknown>;
}

export type DatasetRecord = CompanyRecord | CompanyDetailsRecord | UrlScrapeRecord;

export interface RunLogger {
    info: (message: string) => void;
    warning: (message: string) => void;
    error: (message: string) => void;
}

export interface RunContext {
    pushData: (record: DatasetRecord, dedupeKey?: string) => Promise<boolean>;
    log: RunLogger;
}

export interface PushOutcome {
    ok: boolean;
    reason?: 'spending-limit' | 'save-failed';
    /** Whether the row reached the dataset before the run had to stop. */
    saved?: boolean;
    /** Sanitized storage error detail (only for `save-failed`). */
    detail?: string;
}

export interface PaywallOutput {
    detected: boolean;
    isPaying: boolean;
    pricingTier: string | null;
    limited: boolean;
    blocked: boolean;
    freeTierMaxItems: number | null;
}

export interface RunSummary {
    totalPushed: number;
    tasksRequested: number;
    tasksCompleted: number;
    leadDetailsEnabled: boolean;
    errors: string[];
    spendingLimitReached: boolean;
    /** True when results could not be stored, so the run had to end early. */
    saveFailed: boolean;
    paywall: PaywallOutput;
}

export interface LocalRunOptions {
    useProxy?: boolean;
    outputFile?: string;
}
