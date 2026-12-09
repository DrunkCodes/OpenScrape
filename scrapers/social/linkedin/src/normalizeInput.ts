import type { ActorInput, NormalizedInput, PostSearchMode, SearchMode } from './types.js';

function clamp(value: number, min: number, max: number): number {
    return Math.min(Math.max(value, min), max);
}

function arr<T>(value: T[] | undefined): T[] {
    return Array.isArray(value) ? value.filter((v) => v !== null && v !== undefined && String(v).trim() !== '') : [];
}

function applyLegacySearch(raw: ActorInput): ActorInput {
    if (!raw.enableSearch || !arr(raw.searchQueries).length) return raw;

    const entity = raw.searchEntity ?? 'people';
    const queries = arr(raw.searchQueries);
    const location = (raw.searchLocation ?? '').trim();
    const perQuery = raw.resultsPerQuery;

    if (entity === 'people') {
        return {
            ...raw,
            enableProfiles: true,
            profileSearchMode: 'keyword',
            profileKeywords: queries,
            profileLocation: (raw.profileLocation ?? location).trim(),
            profileTitle: (raw.profileTitle ?? raw.searchTitle ?? '').trim(),
            profileCurrentCompany: (raw.profileCurrentCompany ?? raw.searchCurrentCompany ?? '').trim(),
            profilePastCompany: (raw.profilePastCompany ?? raw.searchPastCompany ?? '').trim(),
            profileIndustry: (raw.profileIndustry ?? raw.searchIndustry ?? '').trim(),
            profileSchool: (raw.profileSchool ?? raw.searchSchool ?? '').trim(),
            profilesPerQuery: raw.profilesPerQuery ?? perQuery,
        };
    }

    if (entity === 'companies') {
        return {
            ...raw,
            enableCompanies: true,
            companySearchMode: 'keyword',
            companyKeywords: queries,
            companyLocation: (raw.companyLocation ?? location).trim(),
            companyIndustry: (raw.companyIndustry ?? raw.searchIndustry ?? '').trim(),
            companySize: (raw.companySize ?? raw.searchCompanySize ?? '').trim(),
            companyHeadquarters: (raw.companyHeadquarters ?? raw.searchHeadquarters ?? '').trim(),
            companiesPerQuery: raw.companiesPerQuery ?? perQuery,
        };
    }

    return {
        ...raw,
        enablePosts: true,
        postSearchMode: 'keyword',
        postKeywords: queries,
        postLocation: (raw.postLocation ?? location).trim(),
        postAuthor: (raw.postAuthor ?? raw.searchPostAuthor ?? '').trim(),
        postCompany: (raw.postCompany ?? raw.searchPostCompany ?? '').trim(),
        postTopic: (raw.postTopic ?? raw.searchTopic ?? '').trim(),
        postsPerQuery: raw.postsPerQuery ?? perQuery,
    };
}

function inferSearchMode(
    explicit: SearchMode | PostSearchMode | undefined,
    urlValues: string[],
    keywordValues: string[],
    defaultMode: SearchMode | PostSearchMode,
): SearchMode | PostSearchMode {
    if (explicit) return explicit;
    if (keywordValues.length) return 'keyword';
    if (urlValues.length) return defaultMode === 'profile' ? 'profile' : 'url';
    return defaultMode;
}

export function normalizeInput(rawInput: ActorInput): NormalizedInput {
    const raw = applyLegacySearch(rawInput);

    const profileKeywords = arr(raw.profileKeywords);
    const companyKeywords = arr(raw.companyKeywords);
    const postKeywords = arr(raw.postKeywords);
    const profileUrls = arr(raw.profileUrls);
    const companyUrls = arr(raw.companyUrls);
    const postUrls = arr(raw.postUrls);
    const activityProfiles = arr(raw.activityProfiles);

    const profileSearchMode = inferSearchMode(
        raw.profileSearchMode,
        profileUrls,
        profileKeywords,
        'url',
    ) as SearchMode;

    const companySearchMode = inferSearchMode(
        raw.companySearchMode,
        companyUrls,
        companyKeywords,
        'url',
    ) as SearchMode;

    const postSearchMode = inferSearchMode(
        raw.postSearchMode,
        postUrls.length ? postUrls : activityProfiles,
        postKeywords,
        'url',
    ) as PostSearchMode;

    return {
        ...raw,
        enableJobs: raw.enableJobs !== false,
        jobKeywords: arr(raw.jobKeywords),
        jobTitle: (raw.jobTitle ?? '').trim(),
        jobCompany: (raw.jobCompany ?? '').trim(),
        jobLocation: (raw.jobLocation ?? 'United States').trim(),
        jobExperienceLevels: arr(raw.jobExperienceLevels),
        jobTypes: arr(raw.jobTypes),
        jobRemote: arr(raw.jobRemote),
        jobDatePosted: raw.jobDatePosted ?? 'any',
        jobSort: raw.jobSort ?? 'relevance',
        jobsPerQuery: clamp(raw.jobsPerQuery ?? raw.maxItems ?? 25, 1, 1000),
        fetchJobDetails: raw.fetchJobDetails !== false,

        enableProfiles: raw.enableProfiles === true,
        profileSearchMode,
        profileUrls,
        profileKeywords,
        profileLocation: (raw.profileLocation ?? raw.searchLocation ?? '').trim(),
        profileTitle: (raw.profileTitle ?? raw.searchTitle ?? '').trim(),
        profileCurrentCompany: (raw.profileCurrentCompany ?? raw.searchCurrentCompany ?? '').trim(),
        profilePastCompany: (raw.profilePastCompany ?? raw.searchPastCompany ?? '').trim(),
        profileIndustry: (raw.profileIndustry ?? raw.searchIndustry ?? '').trim(),
        profileSchool: (raw.profileSchool ?? raw.searchSchool ?? '').trim(),
        profilesPerQuery: clamp(raw.profilesPerQuery ?? raw.resultsPerQuery ?? raw.maxItems ?? 25, 1, 1000),

        enableCompanies: raw.enableCompanies === true,
        companySearchMode,
        companyUrls,
        companyKeywords,
        companyLocation: (raw.companyLocation ?? raw.searchLocation ?? '').trim(),
        companyIndustry: (raw.companyIndustry ?? raw.searchIndustry ?? '').trim(),
        companySize: (raw.companySize ?? raw.searchCompanySize ?? '').trim(),
        companyHeadquarters: (raw.companyHeadquarters ?? raw.searchHeadquarters ?? '').trim(),
        companiesPerQuery: clamp(raw.companiesPerQuery ?? raw.resultsPerQuery ?? raw.maxItems ?? 25, 1, 1000),
        companyDiscoveryViaJobs: raw.companyDiscoveryViaJobs !== false,

        enablePosts: raw.enablePosts === true,
        postSearchMode,
        postUrls,
        activityProfiles,
        postsPerProfile: clamp(raw.postsPerProfile ?? 20, 1, 500),
        postKeywords,
        postLocation: (raw.postLocation ?? raw.searchLocation ?? '').trim(),
        postAuthor: (raw.postAuthor ?? raw.searchPostAuthor ?? '').trim(),
        postCompany: (raw.postCompany ?? raw.searchPostCompany ?? '').trim(),
        postTopic: (raw.postTopic ?? raw.searchTopic ?? '').trim(),
        postDatePosted: raw.postDatePosted ?? 'any',
        postSort: raw.postSort ?? 'relevance',
        postsPerQuery: clamp(raw.postsPerQuery ?? raw.resultsPerQuery ?? raw.maxItems ?? 25, 1, 1000),

        serpProvider: raw.serpProvider ?? 'native',
        serpApiKey: (raw.serpApiKey ?? process.env.SERPAPI_KEY ?? '').trim(),

        enableEnrichment: raw.enableEnrichment === true,
        enrichEmailPatterns: raw.enrichEmailPatterns !== false,
        enrichWikidata: raw.enrichWikidata !== false,
        enrichGithub: raw.enrichGithub !== false,
        enrichCompanyWebsite: raw.enrichCompanyWebsite !== false,

        includeComments: raw.includeComments !== false,

        maxItems: clamp(raw.maxItems ?? 1000, 1, 100000),
        includeRaw: raw.includeRaw === true,
    };
}