export type WebhookFormat = 'json' | 'slack';

export interface ProxyConfigurationInput {
    useApifyProxy?: boolean;
    apifyProxyGroups?: string[];
    apifyProxyCountry?: string;
    proxyUrls?: string[];
}

export interface ActorInput {
    /** Section 1 — recently funded. */
    enableRecentlyFunded?: boolean;
    /** Extra keywords to broaden the funding listing (optional). */
    recentlyFundedKeywords?: string[];
    /** Max companies from this section. */
    maxRecentlyFunded?: number;

    /** Section 2 — general startup coverage. */
    enableStartupNews?: boolean;
    /** Keywords to focus the startup coverage (optional). */
    startupNewsKeywords?: string[];
    /** Max companies from this section. */
    maxStartupNews?: number;

    /** Section 3 — keyword search. */
    enableSearch?: boolean;
    keywords?: string[];
    /** Max companies from this section. */
    maxSearch?: number;

    /** Section 4 — investor portfolio prospecting. */
    enableBackedBy?: boolean;
    investors?: string[];
    /** Extra keywords to widen the investor search (optional). */
    backedByKeywords?: string[];
    /** Max companies from this section. */
    maxBackedBy?: number;

    /** Section 5 — single-company research. */
    enableCompanyResearch?: boolean;
    companies?: string[];
    /** Extra search keywords to widen the company coverage (optional). */
    companyResearchKeywords?: string[];
    /** Max companies from this section. */
    maxCompanyResearch?: number;

    /** Look up each company's public website, email, phone and socials. */
    enableLeadDetails?: boolean;
    /** Only coverage published within the last N days (0 = all). */
    maxAgeDays?: number;
    /** Region tag stored on each record. */
    region?: string;
    webhookUrl?: string;
    webhookFormat?: WebhookFormat;
    proxyConfiguration?: ProxyConfigurationInput;
}

/** One collection section, normalized. */
export interface Section {
    enabled: boolean;
    keywords: string[];
    /** Cap on companies from this section. */
    maxCompanies: number;
}

export interface NormalizedInput {
    recentlyFunded: Section;
    startupNews: Section;
    search: Section;
    backedBy: Section;
    companyResearch: Section;
    /** Investor names for the backed-by section. */
    investors: string[];
    /** Company names for the company-research section. */
    companies: string[];
    enableLeadDetails: boolean;
    maxAgeDays: number;
    region: string;
    webhookUrl: string;
    webhookFormat: WebhookFormat;
}

/** One funded company / startup lead. */
export interface FundingRecord {
    featureType: 'funding';
    mode: string;
    /** Section id (collection mode) that produced this record. */
    section: string;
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
    // Lead details (when enableLeadDetails is on)
    website?: string | null;
    websiteDomain?: string | null;
    websiteConfidence?: string | null;
    email?: string | null;
    emails?: string[];
    phone?: string | null;
    phones?: string[];
    socials?: Record<string, string>;
    linkedinUrl?: string | null;
    twitterUrl?: string | null;
    enriched?: boolean;
    confidence?: string | null;
    hasLeadDetails?: boolean;
    scrapedAt: string;
}

export type DatasetRecord = FundingRecord;

export interface RunContext {
    /** Push one record; return false when the run should stop (budget/limits). */
    pushData: (record: DatasetRecord) => Promise<boolean | void>;
    log: {
        info: (message: string) => void;
        warning: (message: string) => void;
        error: (message: string) => void;
    };
}

export interface RunSummary {
    companiesExported: number;
    articlesRead: number;
    articlesSkipped: number;
    /** Companies exported per section (section id → count). */
    perSection: Record<string, number>;
    leadDetailsEnabled: boolean;
    companiesWithLeadDetails: number;
    errors: string[];
    spendingLimitReached: boolean;
    paywall: {
        detected: boolean;
        isPaying: boolean;
        pricingTier: string | null;
        blocked: boolean;
        limited: boolean;
    };
}
