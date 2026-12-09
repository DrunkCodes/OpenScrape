/**
 * Map Apify Console input to normalized internal input with defaults applied.
 */

import { DEFAULTS } from './config/constants.js';
import type {
    ActorInput,
    CreateListItem,
    CreatePostItem,
    CommunityPostItem,
    ListMemberItem,
    NormalizedInput,
    QuoteItem,
    ReplyItem,
} from './types.js';
import { stripAt, uniqueStrings } from './utils/batching.js';
import { extractTweetId } from './utils/urlParser.js';

function arr<T>(value: T[] | undefined): T[] {
    return Array.isArray(value) ? value : [];
}

/** Keep only non-empty, trimmed strings from a user-provided string list. */
function cleanStrings(value: string[] | undefined): string[] {
    return arr(value)
        .map((s) => (typeof s === 'string' ? s.trim() : ''))
        .filter((s) => s.length > 0);
}

/**
 * Interpret a free-form tweet reference (raw numeric id OR full x.com URL) and
 * route it to the right item field so downstream resolution stays correct.
 */
function asTweetRef(value: string): { tweetId?: string; tweetUrl?: string } {
    const v = value.trim();
    if (!v) return {};
    if (/^\d+$/.test(v)) return { tweetId: v };
    return { tweetUrl: v };
}

/** Merge raw id list + URL list into a de-duplicated list of tweet ids. */
function tweetIds(ids: string[] | undefined, urls: string[] | undefined): string[] {
    const fromUrls = arr(urls)
        .map((u) => extractTweetId(u))
        .filter((x): x is string => Boolean(x));
    return uniqueStrings([...arr(ids), ...fromUrls]);
}

function usernames(value: string[] | undefined): string[] {
    return uniqueStrings(arr(value).map(stripAt));
}

function trimStr(value: string | undefined): string {
    return (value ?? '').trim();
}

/**
 * Assemble the sticky proxy into `host:port@user:pass`. A full `userProxy`
 * string wins (advanced escape hatch); otherwise it is built from the separate
 * host/port/username/password fields. Returns '' if nothing usable is provided.
 */
function buildProxy(input: ActorInput): string {
    const full = trimStr(input.userProxy);
    if (full) return full;

    const host = trimStr(input.proxyHost);
    const port = String(input.proxyPort ?? '').trim();
    const user = trimStr(input.proxyUsername);
    const pass = trimStr(input.proxyPassword);

    if (!host && !port && !user && !pass) return '';
    return `${host}:${port}@${user}:${pass}`;
}

/** Build the single create-post item from the flat form fields, if provided. */
function flatCreatePosts(input: ActorInput): CreatePostItem[] {
    const text = trimStr(input.postText);
    const mediaUrls = cleanStrings(input.postMediaUrls);
    if (!text && mediaUrls.length === 0) return [];
    const item: CreatePostItem = { text };
    if (mediaUrls.length) item.mediaUrls = mediaUrls;
    if (input.postReplyOptionMode) item.replyOptionMode = input.postReplyOptionMode;
    if (input.postDisableLinkPreview) item.disableLinkPreview = true;
    return [item];
}

/** Build the single reply item from the flat form fields, if provided. */
function flatReplies(input: ActorInput): ReplyItem[] {
    const target = trimStr(input.replyToTweet);
    const text = trimStr(input.replyText);
    if (!target) return [];
    const mediaUrls = cleanStrings(input.replyMediaUrls);
    const item: ReplyItem = { ...asTweetRef(target), text };
    if (mediaUrls.length) item.mediaUrls = mediaUrls;
    return [item];
}

/** Build the single quote item from the flat form fields, if provided. */
function flatQuotes(input: ActorInput): QuoteItem[] {
    const target = trimStr(input.quoteTweet);
    const text = trimStr(input.quoteText);
    if (!target) return [];
    const mediaUrls = cleanStrings(input.quoteMediaUrls);
    const item: QuoteItem = { ...asTweetRef(target), text };
    const quotedUsername = stripAt(trimStr(input.quoteUsername));
    if (quotedUsername) item.quotedUsername = quotedUsername;
    if (mediaUrls.length) item.mediaUrls = mediaUrls;
    return [item];
}

/** Build the single create-list item from the flat form fields, if provided. */
function flatCreateLists(input: ActorInput): CreateListItem[] {
    const name = trimStr(input.newListName);
    if (!name) return [];
    const item: CreateListItem = { name };
    const description = trimStr(input.newListDescription);
    if (description) item.description = description;
    if (input.newListPrivate !== undefined) item.isPrivate = input.newListPrivate;
    return [item];
}

/** Expand a list id + username list into one member item per username. */
function flatListMembers(listId: string | undefined, names: string[] | undefined): ListMemberItem[] {
    const id = trimStr(listId);
    if (!id) return [];
    return uniqueStrings(cleanStrings(names).map(stripAt)).map((username) => ({ listId: id, username }));
}

/** Build the single community-post item from the flat form fields, if provided. */
function flatCommunityPosts(input: ActorInput): CommunityPostItem[] {
    const communityId = trimStr(input.communityId);
    const text = trimStr(input.communityPostText);
    if (!communityId || !text) return [];
    const mediaUrls = cleanStrings(input.communityPostMediaUrls);
    const item: CommunityPostItem = { communityId, text };
    if (mediaUrls.length) item.mediaUrls = mediaUrls;
    return [item];
}

export function normalizeInput(input: ActorInput): NormalizedInput {
    return {
        maxActions: input.maxActions === 0 ? Number.MAX_SAFE_INTEGER : input.maxActions ?? DEFAULTS.maxActions,
        delayBetweenActionsMs: input.delayBetweenActionsMs ?? DEFAULTS.delayBetweenActionsMs,
        maxRetries: input.maxRetries ?? DEFAULTS.maxRetries,
        retryBaseDelayMs: input.retryBaseDelayMs ?? DEFAULTS.retryBaseDelayMs,
        retryMaxDelayMs: input.retryMaxDelayMs ?? DEFAULTS.retryMaxDelayMs,
        stopOnAuthOrProxyError: input.stopOnAuthOrProxyError ?? DEFAULTS.stopOnAuthOrProxyError,
        includeRaw: input.includeRaw ?? false,

        authToken: trimStr(input.authToken),
        userProxy: buildProxy(input),

        enablePosts: input.enablePosts ?? false,
        createPosts: [...flatCreatePosts(input), ...arr(input.createPosts)],
        replies: [...flatReplies(input), ...arr(input.replies)],
        quotes: [...flatQuotes(input), ...arr(input.quotes)],
        deleteTweetIds: tweetIds(input.deleteTweetIds, input.deleteTweetUrls),

        enableEngagement: input.enableEngagement ?? false,
        likeTweetIds: tweetIds(input.likeTweetIds, input.likeTweetUrls),
        unlikeTweetIds: tweetIds(input.unlikeTweetIds, input.unlikeTweetUrls),
        retweetTweetIds: tweetIds(input.retweetTweetIds, input.retweetTweetUrls),
        unretweetTweetIds: tweetIds(input.unretweetTweetIds, input.unretweetTweetUrls),
        bookmarkTweetIds: tweetIds(input.bookmarkTweetIds, input.bookmarkTweetUrls),
        unbookmarkTweetIds: tweetIds(input.unbookmarkTweetIds, input.unbookmarkTweetUrls),
        followUserIds: uniqueStrings(arr(input.followUserIds)),
        followUsernames: usernames(input.followUsernames),
        unfollowUserIds: uniqueStrings(arr(input.unfollowUserIds)),
        unfollowUsernames: usernames(input.unfollowUsernames),

        enableProfile: input.enableProfile ?? false,
        profileName: trimStr(input.profileName),
        profileBio: trimStr(input.profileBio),
        profileLocation: trimStr(input.profileLocation),
        profileWebsite: trimStr(input.profileWebsite),
        avatarUrl: trimStr(input.avatarUrl),
        bannerUrl: trimStr(input.bannerUrl),

        enableLists: input.enableLists ?? false,
        createLists: [...flatCreateLists(input), ...arr(input.createLists)],
        addListMembers: [...flatListMembers(input.addMembersListId, input.addMemberUsernames), ...arr(input.addListMembers)],
        removeListMembers: [
            ...flatListMembers(input.removeMembersListId, input.removeMemberUsernames),
            ...arr(input.removeListMembers),
        ],

        enableCommunities: input.enableCommunities ?? false,
        communityPosts: [...flatCommunityPosts(input), ...arr(input.communityPosts)],
        communityReplies: arr(input.communityReplies),
        communityQuotes: arr(input.communityQuotes),
        joinCommunityIds: uniqueStrings(arr(input.joinCommunityIds)),
        leaveCommunityIds: uniqueStrings(arr(input.leaveCommunityIds)),
    };
}
