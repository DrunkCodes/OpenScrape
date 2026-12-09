/**
 * Core types for the X Content Publisher Apify Actor.
 *
 * Output shape follows the per-action `ActionResult` row (DETAILED_PLAN.md §D):
 * every attempted action emits exactly one flat, self-describing record.
 */

/** Discriminator on every dataset row. */
export type ActionType =
    | 'create_post'
    | 'reply'
    | 'quote'
    | 'delete_post'
    | 'like'
    | 'unlike'
    | 'retweet'
    | 'unretweet'
    | 'bookmark'
    | 'unbookmark'
    | 'follow'
    | 'unfollow'
    | 'update_profile'
    | 'update_avatar'
    | 'update_banner'
    | 'create_list'
    | 'add_list_member'
    | 'remove_list_member'
    | 'community_post'
    | 'community_reply'
    | 'community_quote'
    | 'join_community'
    | 'leave_community';

/** Outcome of a single action. */
export type ActionStatus = 'success' | 'failed' | 'skipped';

export type ReplyOptionMode =
    | 'everyone'
    | 'accounts_you_follow'
    | 'accounts_you_follow_and_followed'
    | 'mentioned_accounts'
    | 'verified_accounts'
    | 'regions';

/**
 * A single media item accepted from the user. Exactly one source must be set:
 *  - a public `url` (fetched + uploaded upstream),
 *  - base64 `data` + MIME `type`, or
 *  - a pre-uploaded `media_id` (advanced; must belong to the same account).
 */
export interface MediaInput {
    url?: string;
    data?: string;
    type?: string;
    media_id?: string;
}

/** Resolved media object sent upstream (`{url}`, `{data,type}`, or `{media_id}`). */
export type MediaPayload = { url: string } | { data: string; type: string } | { media_id: string };

// --- Per-action input item shapes -----------------------------------------

export interface CreatePostItem {
    text?: string;
    mediaUrls?: string[];
    media?: MediaInput[];
    replyOptionMode?: ReplyOptionMode;
    replyOptionRegions?: string[];
    disableLinkPreview?: boolean;
}

export interface ReplyItem {
    tweetId?: string;
    tweetUrl?: string;
    text?: string;
    mediaUrls?: string[];
    media?: MediaInput[];
    disableLinkPreview?: boolean;
}

export interface QuoteItem {
    tweetId?: string;
    tweetUrl?: string;
    quotedUsername?: string;
    text?: string;
    mediaUrls?: string[];
    media?: MediaInput[];
    disableLinkPreview?: boolean;
}

export interface CreateListItem {
    name?: string;
    description?: string;
    isPrivate?: boolean;
}

export interface ListMemberItem {
    listId?: string;
    userId?: string;
    username?: string;
}

export interface CommunityPostItem {
    communityId?: string;
    text?: string;
    mediaUrls?: string[];
    media?: MediaInput[];
    disableLinkPreview?: boolean;
}

export interface CommunityReplyItem {
    communityId?: string;
    tweetId?: string;
    tweetUrl?: string;
    text?: string;
    mediaUrls?: string[];
    media?: MediaInput[];
    disableLinkPreview?: boolean;
}

export interface CommunityQuoteItem {
    communityId?: string;
    tweetId?: string;
    tweetUrl?: string;
    quotedUsername?: string;
    text?: string;
    mediaUrls?: string[];
    media?: MediaInput[];
    disableLinkPreview?: boolean;
}

// --- Raw actor input --------------------------------------------------------

/** Raw actor input from Apify Console / API. */
export interface ActorInput {
    // Safety + global
    maxActions?: number;
    delayBetweenActionsMs?: number;
    maxRetries?: number;
    retryBaseDelayMs?: number;
    retryMaxDelayMs?: number;
    stopOnAuthOrProxyError?: boolean;
    includeRaw?: boolean;

    // Account session + proxy
    authToken?: string;
    /** Sticky proxy supplied as separate, user-friendly fields. */
    proxyHost?: string;
    proxyPort?: string | number;
    proxyUsername?: string;
    proxyPassword?: string;
    /** Advanced: full proxy string host:port@user:pass (overrides the fields above). */
    userProxy?: string;

    // Posts
    enablePosts?: boolean;
    // Simple single-item form fields (merged with the bulk arrays below).
    postText?: string;
    postMediaUrls?: string[];
    postReplyOptionMode?: ReplyOptionMode;
    postDisableLinkPreview?: boolean;
    replyToTweet?: string;
    replyText?: string;
    replyMediaUrls?: string[];
    quoteTweet?: string;
    quoteUsername?: string;
    quoteText?: string;
    quoteMediaUrls?: string[];
    // Advanced bulk arrays.
    createPosts?: CreatePostItem[];
    replies?: ReplyItem[];
    quotes?: QuoteItem[];
    deleteTweetIds?: string[];
    deleteTweetUrls?: string[];

    // Engagement
    enableEngagement?: boolean;
    likeTweetIds?: string[];
    likeTweetUrls?: string[];
    unlikeTweetIds?: string[];
    unlikeTweetUrls?: string[];
    retweetTweetIds?: string[];
    retweetTweetUrls?: string[];
    unretweetTweetIds?: string[];
    unretweetTweetUrls?: string[];
    bookmarkTweetIds?: string[];
    bookmarkTweetUrls?: string[];
    unbookmarkTweetIds?: string[];
    unbookmarkTweetUrls?: string[];
    followUserIds?: string[];
    followUsernames?: string[];
    unfollowUserIds?: string[];
    unfollowUsernames?: string[];

    // Profile
    enableProfile?: boolean;
    profileName?: string;
    profileBio?: string;
    profileLocation?: string;
    profileWebsite?: string;
    avatarUrl?: string;
    bannerUrl?: string;

    // Lists
    enableLists?: boolean;
    // Simple single-item form fields (merged with the bulk arrays below).
    newListName?: string;
    newListDescription?: string;
    newListPrivate?: boolean;
    addMembersListId?: string;
    addMemberUsernames?: string[];
    removeMembersListId?: string;
    removeMemberUsernames?: string[];
    // Advanced bulk arrays.
    createLists?: CreateListItem[];
    addListMembers?: ListMemberItem[];
    removeListMembers?: ListMemberItem[];

    // Communities
    enableCommunities?: boolean;
    // Simple single-item form fields (merged with the bulk arrays below).
    communityId?: string;
    communityPostText?: string;
    communityPostMediaUrls?: string[];
    // Advanced bulk arrays.
    communityPosts?: CommunityPostItem[];
    communityReplies?: CommunityReplyItem[];
    communityQuotes?: CommunityQuoteItem[];
    joinCommunityIds?: string[];
    leaveCommunityIds?: string[];
}

/** Normalized internal input with defaults applied. */
export interface NormalizedInput {
    maxActions: number;
    delayBetweenActionsMs: number;
    maxRetries: number;
    retryBaseDelayMs: number;
    retryMaxDelayMs: number;
    stopOnAuthOrProxyError: boolean;
    includeRaw: boolean;

    authToken: string;
    userProxy: string;

    enablePosts: boolean;
    createPosts: CreatePostItem[];
    replies: ReplyItem[];
    quotes: QuoteItem[];
    deleteTweetIds: string[];

    enableEngagement: boolean;
    likeTweetIds: string[];
    unlikeTweetIds: string[];
    retweetTweetIds: string[];
    unretweetTweetIds: string[];
    bookmarkTweetIds: string[];
    unbookmarkTweetIds: string[];
    followUserIds: string[];
    followUsernames: string[];
    unfollowUserIds: string[];
    unfollowUsernames: string[];

    enableProfile: boolean;
    profileName: string;
    profileBio: string;
    profileLocation: string;
    profileWebsite: string;
    avatarUrl: string;
    bannerUrl: string;

    enableLists: boolean;
    createLists: CreateListItem[];
    addListMembers: ListMemberItem[];
    removeListMembers: ListMemberItem[];

    enableCommunities: boolean;
    communityPosts: CommunityPostItem[];
    communityReplies: CommunityReplyItem[];
    communityQuotes: CommunityQuoteItem[];
    joinCommunityIds: string[];
    leaveCommunityIds: string[];
}

/** One flat dataset row per attempted action. */
export interface ActionResult {
    actionType: ActionType;
    status: ActionStatus;
    /** Upstream action label from the response (e.g. "create_tweet", "follow"). */
    apiAction: string | null;
    inputRef: string | null;
    /** The id this action targeted (tweet/user/list/community from the input). */
    targetId: string | null;
    /** Primary id created or affected: new tweet id, new list id, account id, etc. */
    resultId: string | null;
    /** Canonical x.com URL when the action created a tweet. */
    resultUrl: string | null;
    /** Secret-free description of the request that was sent for this action. */
    plannedRequest: Record<string, unknown> | null;
    message: string | null;
    timestamp: string;
    raw?: unknown;
}

export interface RunLogger {
    info: (message: string) => void;
    warning: (message: string) => void;
    error: (message: string) => void;
}

export interface RunContext {
    /**
     * Persist one action-result row. On pay-per-event runs this also charges the PPE event.
     * Returns false when the user's spend limit is hit after a successful write.
     * May throw SpendingLimitReachedError when budget is exhausted with nothing written.
     */
    pushData: (record: ActionResult) => Promise<boolean | void>;
    log: RunLogger;
    input: NormalizedInput;
}

export interface RunSummary {
    enabledGroups: string[];
    plannedActions: number;
    statusCounts: Record<ActionStatus, number>;
    actionTypeCounts: Record<string, number>;
    upstreamRequestCount: number;
    stoppedEarly: boolean;
    errors: string[];
    /** True when PPE max total charge was hit and remaining actions were skipped. */
    spendingLimitReached: boolean;
}

export interface RetryOptions {
    maxRetries: number;
    baseDelayMs: number;
    maxDelayMs: number;
}
