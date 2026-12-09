/**
 * Upstream API paths, batch sizes, and run defaults.
 */

export const API_PATH_PREFIX = '/tw-v2';

export const API_PATHS = {
    search: `${API_PATH_PREFIX}/search`,
    userByUsername: `${API_PATH_PREFIX}/user/by-username`,
    userByUsernames: `${API_PATH_PREFIX}/user/by-usernames`,
    userById: `${API_PATH_PREFIX}/user/by-id`,
    userByIds: `${API_PATH_PREFIX}/user/by-ids`,
    userAboutAccount: `${API_PATH_PREFIX}/user/about-account`,
    userTweets: `${API_PATH_PREFIX}/user/tweets`,
    userTweetsAndReplies: `${API_PATH_PREFIX}/user/tweets-and-replies`,
    userFollowers: `${API_PATH_PREFIX}/user/followers`,
    userFollowing: `${API_PATH_PREFIX}/user/following`,
    userVerifiedFollowers: `${API_PATH_PREFIX}/user/verified-followers`,
    userSubscriptions: `${API_PATH_PREFIX}/user/subscriptions`,
    userFollowersList: `${API_PATH_PREFIX}/user/followers-list`,
    userFollowingList: `${API_PATH_PREFIX}/user/following-list`,
    userFriendship: `${API_PATH_PREFIX}/user/friendship`,
    tweetDetails: `${API_PATH_PREFIX}/tweet/details`,
    tweetDetailsByIds: `${API_PATH_PREFIX}/tweet/details-by-ids`,
    tweetRetweets: `${API_PATH_PREFIX}/tweet/retweets`,
    tweetQuotes: `${API_PATH_PREFIX}/tweet/quotes`,
    tweetTranslate: `${API_PATH_PREFIX}/tweet/translate`,
    listDetails: `${API_PATH_PREFIX}/list/details`,
    listTweets: `${API_PATH_PREFIX}/list/tweets`,
    listMembers: `${API_PATH_PREFIX}/list/members`,
    listFollowers: `${API_PATH_PREFIX}/list/followers`,
    communityDetails: `${API_PATH_PREFIX}/community/details`,
    communityTweets: `${API_PATH_PREFIX}/community/tweets`,
    communityMembers: `${API_PATH_PREFIX}/community/members`,
    communitySearch: `${API_PATH_PREFIX}/community/search`,
    spaceById: `${API_PATH_PREFIX}/space/by-id`,
    spaceStreamUrl: `${API_PATH_PREFIX}/space/stream-url`,
    notifications: `${API_PATH_PREFIX}/interaction/notifications`,
    userAnalytics: `${API_PATH_PREFIX}/interaction/user-analytics`,
    inboxInitialState: `${API_PATH_PREFIX}/interaction/inbox-initial-state`,
    inboxTimelineTrusted: `${API_PATH_PREFIX}/interaction/inbox-timeline-trusted`,
    inboxTimelineUntrusted: `${API_PATH_PREFIX}/interaction/inbox-timeline-untrusted`,
    conversation: `${API_PATH_PREFIX}/interaction/conversation`,
    dmUserUpdates: `${API_PATH_PREFIX}/interaction/dm-user-updates`,
    xchatSetup: `${API_PATH_PREFIX}/xchat/setup`,
    xchatConversations: `${API_PATH_PREFIX}/xchat/conversations`,
    xchatHistory: `${API_PATH_PREFIX}/xchat/history`,
} as const;

export const BATCH = {
    usernames: 50,
    userIds: 50,
    tweetDetailsByIds: 100,
    tweetDetailsByIdsMax: 200,
    dmPermissions: 50,
    xchatCanDm: 100,
} as const;

export const DEFAULTS = {
    maxItems: 100_000,
    maxRetries: 5,
    retryBaseDelayMs: 2_000,
    retryMaxDelayMs: 30_000,
    searchMaxResultsPerQuery: 100,
    searchMaxPages: 100,
    timelineMaxTweets: 0,
    timelineMaxPages: 100,
    repliesMaxPerTweet: 0,
    engagersMaxPerTweet: 0,
    engagersMaxPages: 100,
    networkMaxUsers: 0,
    networkMaxPages: 100,
    networkPageSize: 100,
    listMaxTweets: 0,
    listMaxMembers: 0,
    listMaxPages: 100,
    communityMaxTweets: 0,
    communityMaxMembers: 0,
    communityMaxPages: 100,
    scrapeMaxItems: 0,
    scrapeMaxPages: 100,
    notificationsMax: 0,
    notificationsMaxPages: 100,
    dmMaxMessages: 0,
    cacheTtlSeconds: 0,
    queryMaxLength: 480,
} as const;

export const HTTP_TIMEOUT_MS = {
    connect: 10_000,
    read: 60_000,
} as const;

export function getApiKey(): string {
    const key = process.env.X_DATA_API_KEY?.trim();
    if (!key) {
        throw new Error(
            'Data source is not configured. The actor owner must set the X_DATA_API_KEY environment variable.',
        );
    }
    return key;
}

export const API_BASE_URL = 'https://api.tweetapi.com';

export function getApiBaseUrl(): string {
    const override = process.env.X_DATA_API_BASE_URL?.trim();
    return (override || API_BASE_URL).replace(/\/$/, '');
}

export function isStubMode(): boolean {
    return process.env.X_DATA_API_STUB === '1';
}

/**
 * Strip any trace of the upstream data source (host/URL/provider name) from a
 * message before it reaches logs, dataset rows, or the run summary.
 */
export function redactUpstream(message: string | null | undefined): string {
    if (!message) return message ?? '';
    let out = String(message);
    const base = getApiBaseUrl();
    if (base) {
        out = out.split(base).join('the data source');
        try {
            const host = new URL(base).host;
            if (host) {
                const escaped = host.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                out = out.replace(new RegExp(escaped, 'gi'), 'the data source');
            }
        } catch {
            // base was not a valid URL; nothing more to strip
        }
    }
    out = out.replace(/tweet\s*api/gi, 'the data source');
    return out;
}
