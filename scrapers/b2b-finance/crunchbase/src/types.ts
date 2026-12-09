export type WebhookFormat = 'json' | 'slack';

export interface ProxyConfigurationInput {
    useApifyProxy?: boolean;
    apifyProxyGroups?: string[];
    apifyProxyCountry?: string;
    proxyUrls?: string[];
}

export interface ActorInput {
    /** Collection modes — any combination can run in one run. */
    enableRecentlyFunded?: boolean;
    enableStartupNews?: boolean;
    enableSearch?: boolean;
    keywords?: string[];
    enableBackedBy?: boolean;
    investors?: string[];
    enableCompanyResearch?: boolean;
    companies?: string[];

    /** Lead details: discover each company's public website, email, phone, and socials. */
    enableLeadDetails?: boolean;

    maxArticles?: number;
    maxAgeDays?: number;
    /** Per-mode caps — how much the user wants from each mode. The run's
     *  overall cap is derived from these, not set separately. */
    maxRecentlyFunded?: number;
    maxPerKeyword?: number;
    maxPerInvestor?: number;
    maxPerCompany?: number;
    region?: string;

    webhookUrl?: string;
    webhookFormat?: WebhookFormat;
    proxyConfiguration?: ProxyConfigurationInput;
}

export interface NormalizedInput {
    enableRecentlyFunded: boolean;
    enableStartupNews: boolean;
    enableSearch: boolean;
    enableBackedBy: boolean;
    enableCompanyResearch: boolean;
    keywords: string[];
    investors: string[];
    companies: string[];
    enableLeadDetails: boolean;
    maxArticles: number;
    maxAgeDays: number;
    maxItems: number;
    maxRecentlyFunded: number;
    maxPerKeyword: number;
    maxPerInvestor: number;
    maxPerCompany: number;
    region: string;
    webhookUrl: string;
    webhookFormat: WebhookFormat;
}

export interface RunLogger {
    info: (message: string) => void;
    warning: (message: string) => void;
    error: (message: string) => void;
}

export interface RunContext {
    /** Stream one record to the dataset (+ webhook) — returns false when the spend budget is exhausted. */
    pushData: (record: FundingRecord) => Promise<boolean | void>;
    log: RunLogger;
}

/** One collected company / funding lead. */
export interface FundingRecord {
    _externalId: string;
    featureType: 'funding';
    mode: string;
    company: string;
    title: string;
    url: string;
    source: string;
    publishedAt: string | null;
    amountUsd: number | null;
    amountDisplay: string | null;
    stage: string | null;
    investors: string[];
    summary: string | null;
    articleSummary: string | null;
    category: string | null;
    author: string | null;
    region: string;
    /** Lead-detail fields — present when lead details are enabled. */
    website?: string;
    email?: string;
    emails?: string[];
    phone?: string;
    phones?: string[];
    socials?: Record<string, string>;
    linkedinUrl?: string;
    facebookUrl?: string;
    instagramUrl?: string;
    twitterUrl?: string;
    enriched?: boolean;
    enrichmentLevel?: string;
    confidence?: string;
    scrapedAt: string;
}

/** Paywall block exposed in the run summary for transparency. */
export interface RunSummaryPaywall {
    detected: boolean;
    isPaying: boolean;
    pricingTier: string | null;
    limited: boolean;
    blocked: boolean;
    freeTierMaxItems: number | null;
}

export interface RunSummary {
    modes: string[];
    storiesRead: number;
    companiesCollected: number;
    maxItems: number;
    webhookEnabled: boolean;
    webhookFormat: WebhookFormat;
    spendingLimitReached: boolean;
    errors: string[];
    paywall: RunSummaryPaywall;
}

export interface LocalRunOptions {
    useProxy?: boolean;
    outputFile?: string;
}
