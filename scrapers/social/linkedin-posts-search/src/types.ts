export type PostDatePosted = 'any' | 'month' | 'week' | 'day';
export type PostSort = 'relevance' | 'date';
export type PostSearchMode = 'url' | 'profile' | 'keyword';
export type SerpProvider = 'auto' | 'native' | 'serpapi' | 'google' | 'bing' | 'duckduckgo';

export interface ProxyConfigurationInput {
    useApifyProxy?: boolean;
    apifyProxyGroups?: string[];
    apifyProxyCountry?: string;
    proxyUrls?: string[];
}

export interface ActorInput {
    postSearchMode?: PostSearchMode;
    postUrls?: string[];
    activityProfiles?: string[];
    postsPerProfile?: number;
    postKeywords?: string[];
    postLocation?: string;
    postAuthor?: string;
    postCompany?: string;
    postTopic?: string;
    postDatePosted?: PostDatePosted;
    postSort?: PostSort;
    postsPerQuery?: number;
    includeComments?: boolean;
    serpProvider?: SerpProvider;
    serpApiKey?: string;
    maxItems?: number;
    includeRaw?: boolean;
    proxyConfiguration?: ProxyConfigurationInput;
}

export interface LocalRunOptions {
    useProxy?: boolean;
    outputFile?: string;
}

export interface RunContext {
    pushData: (record: DatasetRecord) => Promise<void>;
    log: {
        info: (message: string) => void;
        warning: (message: string) => void;
        error: (message: string) => void;
    };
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
    searchQuery?: string | null;
    scrapedAt: string;
    raw?: Record<string, unknown>;
}

export type DatasetRecord = PostRecord;

export interface NormalizedInput {
    postSearchMode: PostSearchMode;
    postUrls: string[];
    activityProfiles: string[];
    postsPerProfile: number;
    postKeywords: string[];
    postLocation: string;
    postAuthor: string;
    postCompany: string;
    postTopic: string;
    postDatePosted: PostDatePosted;
    postSort: PostSort;
    postsPerQuery: number;
    serpProvider: SerpProvider;
    serpApiKey: string;
    includeComments: boolean;
    maxItems: number;
    includeRaw: boolean;
}