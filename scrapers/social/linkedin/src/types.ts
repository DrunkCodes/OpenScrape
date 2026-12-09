export type FeatureType =
    | 'job'
    | 'profile'
    | 'company'
    | 'post'
    | 'search_people'
    | 'search_companies'
    | 'search_jobs';

export type JobExperienceLevel =
    | 'internship'
    | 'entry'
    | 'associate'
    | 'mid_senior'
    | 'director'
    | 'executive';
export type JobType = 'full_time' | 'part_time' | 'contract' | 'temporary' | 'internship' | 'volunteer';
export type JobRemote = 'onsite' | 'remote' | 'hybrid';
export type JobDatePosted = 'any' | 'month' | 'week' | 'day';
export type JobSort = 'relevance' | 'date';
export type SearchEntity = 'people' | 'companies' | 'posts';
export type SearchMode = 'url' | 'keyword';
export type PostSearchMode = 'url' | 'profile' | 'keyword';
export type SerpProvider = 'auto' | 'native' | 'serpapi' | 'google' | 'bing' | 'duckduckgo';

export interface ProxyConfigurationInput {
    useApifyProxy?: boolean;
    apifyProxyGroups?: string[];
    apifyProxyCountry?: string;
    proxyUrls?: string[];
}

export interface ActorInput {
    // Jobs (keyless guest API)
    enableJobs?: boolean;
    jobKeywords?: string[];
    jobTitle?: string;
    jobCompany?: string;
    jobLocation?: string;
    jobExperienceLevels?: JobExperienceLevel[];
    jobTypes?: JobType[];
    jobRemote?: JobRemote[];
    jobDatePosted?: JobDatePosted;
    jobSort?: JobSort;
    jobsPerQuery?: number;
    fetchJobDetails?: boolean;

    // People search
    enableProfiles?: boolean;
    profileSearchMode?: SearchMode;
    profileUrls?: string[];
    profileKeywords?: string[];
    profileLocation?: string;
    profileTitle?: string;
    profileCurrentCompany?: string;
    profilePastCompany?: string;
    profileIndustry?: string;
    profileSchool?: string;
    profilesPerQuery?: number;

    // Companies
    enableCompanies?: boolean;
    companySearchMode?: SearchMode;
    companyUrls?: string[];
    companyKeywords?: string[];
    companyLocation?: string;
    companyIndustry?: string;
    companySize?: string;
    companyHeadquarters?: string;
    companiesPerQuery?: number;
    companyDiscoveryViaJobs?: boolean;

    // Posts / activity
    enablePosts?: boolean;
    postSearchMode?: PostSearchMode;
    postUrls?: string[];
    activityProfiles?: string[];
    postsPerProfile?: number;
    postKeywords?: string[];
    postLocation?: string;
    postAuthor?: string;
    postCompany?: string;
    postTopic?: string;
    postDatePosted?: JobDatePosted;
    postSort?: JobSort;
    postsPerQuery?: number;

    // Discovery (keyword search across people / companies / posts)
    serpProvider?: SerpProvider;
    serpApiKey?: string;

    /** @deprecated Use per-feature keyword fields instead */
    enableSearch?: boolean;
    searchQueries?: string[];
    searchEntity?: SearchEntity;
    resultsPerQuery?: number;
    searchLocation?: string;
    searchTitle?: string;
    searchCurrentCompany?: string;
    searchPastCompany?: string;
    searchIndustry?: string;
    searchSchool?: string;
    searchCompanySize?: string;
    searchHeadquarters?: string;
    searchPostAuthor?: string;
    searchPostCompany?: string;
    searchTopic?: string;
    searchDiscoverOnly?: boolean;

    // Enrichment
    enableEnrichment?: boolean;
    enrichEmailPatterns?: boolean;
    enrichWikidata?: boolean;
    enrichGithub?: boolean;
    enrichCompanyWebsite?: boolean;

    // Comments
    includeComments?: boolean;

    // Global
    maxItems?: number;
    includeRaw?: boolean;

    proxyConfiguration?: ProxyConfigurationInput;
}

export interface LocalRunOptions {
    useProxy?: boolean;
    outputFile?: string;
}

export interface RunContext {
    /**
     * Persist one dataset row. On pay-per-event runs this also charges the PPE event.
     * Returns false when the user's spend limit is hit after a successful write.
     * May throw SpendingLimitReachedError when budget is exhausted with nothing written.
     */
    pushData: (record: DatasetRecord) => Promise<boolean | void>;
    log: {
        info: (message: string) => void;
        warning: (message: string) => void;
        error: (message: string) => void;
    };
}

export interface RunSummary {
    enabledFeatures: string[];
    /** True when PPE max total charge was hit and collection stopped early. */
    spendingLimitReached: boolean;
}

export interface JobRecord {
    featureType: 'job';
    jobId: string;
    title: string | null;
    company: string | null;
    companyUrl: string | null;
    companyLogo: string | null;
    location: string | null;
    workplaceType: string | null;
    listedAtISO: string | null;
    postedTimeAgo: string | null;
    applyUrl: string | null;
    jobUrl: string;
    salary: string | null;
    descriptionText: string | null;
    descriptionHtml: string | null;
    seniorityLevel: string | null;
    employmentType: string | null;
    jobFunction: string | null;
    industries: string | null;
    applicantCount: number | null;
    easyApply: boolean | null;
    searchQuery?: string | null;
    position?: number | null;
    scrapedAt: string;
    raw?: Record<string, unknown>;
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
    corporateEmails: string[];
    wikidata?: WikidataEnrichment | null;
    github?: GithubEnrichment | null;
    source: 'voyager' | 'public';
    searchQuery?: string | null;
    scrapedAt: string;
    raw?: Record<string, unknown>;
}

export interface CompanyRecord {
    featureType: 'company';
    companyId: string | null;
    urn: string | null;
    universalName: string | null;
    companyUrl: string;
    name: string | null;
    tagline: string | null;
    description: string | null;
    website: string | null;
    industry: string | null;
    companySize: string | null;
    employeeCount: number | null;
    followerCount: number | null;
    headquarters: string | null;
    founded: string | null;
    specialties: string[];
    logoUrl: string | null;
    emails: string[];
    contactPageUrl: string | null;
    wikidata?: WikidataEnrichment | null;
    source: 'voyager' | 'public';
    searchQuery?: string | null;
    scrapedAt: string;
    raw?: Record<string, unknown>;
}

export interface PostComment {
    author: string | null;
    authorUrl: string | null;
    text: string | null;
    likes: number | null;
}

export interface PostRecord {
    featureType: 'post';
    urn: string | null;
    postUrl: string | null;
    authorName: string | null;
    authorHeadline: string | null;
    authorUrl: string | null;
    authorType: string | null;
    text: string | null;
    createdAtISO: string | null;
    numLikes: number | null;
    numComments: number | null;
    numShares: number | null;
    numReactions: number | null;
    mediaType: string | null;
    mediaUrls: string[];
    articleTitle: string | null;
    articleUrl: string | null;
    sharedContentUrl: string | null;
    comments: PostComment[];
    sourceProfile?: string | null;
    scrapedAt: string;
    raw?: Record<string, unknown>;
}

export type DatasetRecord = JobRecord | ProfileRecord | CompanyRecord | PostRecord;

export interface NormalizedInput extends ActorInput {
    enableJobs: boolean;
    jobKeywords: string[];
    jobTitle: string;
    jobCompany: string;
    jobLocation: string;
    jobExperienceLevels: JobExperienceLevel[];
    jobTypes: JobType[];
    jobRemote: JobRemote[];
    jobDatePosted: JobDatePosted;
    jobSort: JobSort;
    jobsPerQuery: number;
    fetchJobDetails: boolean;

    enableProfiles: boolean;
    profileSearchMode: SearchMode;
    profileUrls: string[];
    profileKeywords: string[];
    profileLocation: string;
    profileTitle: string;
    profileCurrentCompany: string;
    profilePastCompany: string;
    profileIndustry: string;
    profileSchool: string;
    profilesPerQuery: number;

    enableCompanies: boolean;
    companySearchMode: SearchMode;
    companyUrls: string[];
    companyKeywords: string[];
    companyLocation: string;
    companyIndustry: string;
    companySize: string;
    companyHeadquarters: string;
    companiesPerQuery: number;
    companyDiscoveryViaJobs: boolean;

    enablePosts: boolean;
    postSearchMode: PostSearchMode;
    postUrls: string[];
    activityProfiles: string[];
    postsPerProfile: number;
    postKeywords: string[];
    postLocation: string;
    postAuthor: string;
    postCompany: string;
    postTopic: string;
    postDatePosted: JobDatePosted;
    postSort: JobSort;
    postsPerQuery: number;

    serpProvider: SerpProvider;
    serpApiKey: string;

    enableEnrichment: boolean;
    enrichEmailPatterns: boolean;
    enrichWikidata: boolean;
    enrichGithub: boolean;
    enrichCompanyWebsite: boolean;

    includeComments: boolean;

    maxItems: number;
    includeRaw: boolean;
}
