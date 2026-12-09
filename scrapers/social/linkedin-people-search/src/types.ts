export type SearchMode = 'url' | 'keyword';
export type SerpProvider = 'auto' | 'native' | 'serpapi' | 'google' | 'bing' | 'duckduckgo';

export interface ProxyConfigurationInput {
    useApifyProxy?: boolean;
    apifyProxyGroups?: string[];
    apifyProxyCountry?: string;
    proxyUrls?: string[];
}

export interface ActorInput {
    searchMode?: SearchMode;
    profileUrls?: string[];
    keywords?: string[];
    location?: string;
    title?: string;
    currentCompany?: string;
    pastCompany?: string;
    industry?: string;
    school?: string;
    profilesPerQuery?: number;

    serpProvider?: SerpProvider;
    serpApiKey?: string;

    /** Look up emails, phones, and social links for each profile. */
    findContacts?: boolean;
    /** @deprecated Use findContacts */
    enableEnrichment?: boolean;
    /** @deprecated Use findContacts */
    discoverContactsOnWeb?: boolean;

    maxItems?: number;
    includeRaw?: boolean;

    proxyConfiguration?: ProxyConfigurationInput;
}

export interface LocalRunOptions {
    useProxy?: boolean;
    outputFile?: string;
}

export interface RunContext {
    pushData: (record: ProfileRecord) => Promise<void>;
    log: {
        info: (message: string) => void;
        warning: (message: string) => void;
        error: (message: string) => void;
    };
    webSearch?: import('./utils/identityResolver.js').WebSearchPort;
}

export interface ExperienceEntry {
    title: string | null;
    company: string | null;
    companyUrl?: string | null;
    dateRange?: string | null;
    location?: string | null;
    description?: string | null;
}

export interface EducationEntry {
    school: string | null;
    degree?: string | null;
    field?: string | null;
    dateRange?: string | null;
}

export interface WikidataEnrichment {
    id: string | null;
    description: string | null;
    officialWebsite: string | null;
    occupations: string[];
    employers: string[];
    educatedAt: string[];
    socialLinks: Record<string, string>;
}

export interface CompanyEnrichment {
    name: string | null;
    website: string | null;
    industry: string | null;
    companySize: string | null;
    employeeCount: number | null;
    headquarters: string | null;
    description: string | null;
    linkedinUrl: string | null;
}

export interface ContactDiscoveryFinding {
    type: string;
    value: string;
    source: string;
    confidence: string;
}

export interface ContactDiscoveryMeta {
    method: 'web-identity';
    searchQueries: string[];
    sources: string[];
    findings: ContactDiscoveryFinding[];
}

export interface GithubEnrichment {
    login: string | null;
    name: string | null;
    company: string | null;
    blog: string | null;
    location: string | null;
    bio: string | null;
    publicRepos: number | null;
    followers: number | null;
    profileUrl: string | null;
}

export interface ProfileRecord {
    featureType: 'profile';
    publicIdentifier: string | null;
    urn: string | null;
    profileUrl: string;
    firstName: string | null;
    lastName: string | null;
    fullName: string | null;
    headline: string | null;
    summary: string | null;
    location: string | null;
    country: string | null;
    industry: string | null;
    currentTitle: string | null;
    currentCompany: string | null;
    connectionsCount: number | null;
    followersCount: number | null;
    pictureUrl: string | null;
    experience: ExperienceEntry[];
    education: EducationEntry[];
    skills: string[];
    languages: string[];
    certifications: string[];
    websites: string[];
    emails: string[];
    phoneNumber: string | null;
    socialLinks: Record<string, string>;
    contactPageUrl: string | null;
    contactDiscovery?: ContactDiscoveryMeta | null;
    currentCompanyInfo?: CompanyEnrichment | null;
    wikidata?: WikidataEnrichment | null;
    github?: GithubEnrichment | null;
    source: 'voyager' | 'public';
    searchQuery?: string | null;
    scrapedAt: string;
    raw?: Record<string, unknown>;
}

export type DatasetRecord = ProfileRecord;

export interface NormalizedInput extends ActorInput {
    searchMode: SearchMode;
    profileUrls: string[];
    keywords: string[];
    location: string;
    title: string;
    currentCompany: string;
    pastCompany: string;
    industry: string;
    school: string;
    profilesPerQuery: number;

    serpProvider: SerpProvider;
    serpApiKey: string;

    findContacts: boolean;

    maxItems: number;
    includeRaw: boolean;
}