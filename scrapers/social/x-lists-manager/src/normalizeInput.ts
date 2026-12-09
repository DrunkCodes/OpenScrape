/**
 * Map Apify Console input to normalized internal input with defaults applied.
 * Handles list-target extraction (IDs and URLs in one field), flat MANAGE form
 * fields merged with the advanced bulk arrays, and proxy assembly.
 */

import { DEFAULTS } from './config/constants.js';
import type {
    ActorInput,
    CreateListItem,
    ListMemberItem,
    ListScrapeType,
    NormalizedInput,
    TweetFilters,
    UpdateListItem,
} from './types.js';
import { stripAt, uniqueStrings } from './utils/batching.js';
import { buildProxy } from './utils/proxy.js';
import { extractListIds } from './utils/urlParser.js';

function arr<T>(value: T[] | undefined): T[] {
    return Array.isArray(value) ? value : [];
}

function cleanStrings(value: string[] | undefined): string[] {
    return arr(value)
        .map((s) => (typeof s === 'string' ? s.trim() : ''))
        .filter((s) => s.length > 0);
}

function trimStr(value: string | undefined): string {
    return (value ?? '').trim();
}

function num(value: number | undefined, fallback = 0): number {
    return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

const VALID_SCRAPE_TYPES: ListScrapeType[] = ['details', 'tweets', 'members', 'followers'];

function normalizeScrapeTypes(value: ListScrapeType[] | undefined): ListScrapeType[] {
    const picked = arr(value).filter((t): t is ListScrapeType => VALID_SCRAPE_TYPES.includes(t));
    return picked.length ? uniqueStrings(picked as string[]) as ListScrapeType[] : ['tweets'];
}

function buildFilters(input: ActorInput): TweetFilters {
    return {
        language: trimStr(input.filterLanguage),
        minLikes: num(input.minLikes),
        minRetweets: num(input.minRetweets),
        minReplies: num(input.minReplies),
        excludeRetweets: input.excludeRetweets ?? false,
        excludeReplies: input.excludeReplies ?? false,
        onlyVerifiedAuthors: input.onlyVerifiedAuthors ?? false,
        fromDate: trimStr(input.fromDate),
        toDate: trimStr(input.toDate),
        mustContainText: trimStr(input.mustContainText),
        mustNotContainText: trimStr(input.mustNotContainText),
        hasMedia: input.hasMedia ?? false,
        hasLinks: input.hasLinks ?? false,
    };
}

/** The single create-list item from the flat form fields, if provided. */
function flatCreateLists(input: ActorInput): CreateListItem[] {
    const name = trimStr(input.createListName);
    if (!name) return [];
    const item: CreateListItem = { name };
    const description = trimStr(input.createListDescription);
    if (description) item.description = description;
    if (input.createListPrivate !== undefined) item.isPrivate = input.createListPrivate;
    return [item];
}

/** Expand a list id + @handle list into one member item per handle. */
function flatListMembers(listId: string | undefined, handles: string[] | undefined): ListMemberItem[] {
    const id = trimStr(listId);
    if (!id) return [];
    return uniqueStrings(cleanStrings(handles).map(stripAt)).map((username) => ({ listId: id, username }));
}

export function normalizeInput(input: ActorInput): NormalizedInput {
    const listIds = uniqueStrings(
        extractListIds([...arr(input.listTargets), ...arr(input.listIds), ...arr(input.listUrls)]),
    );

    return {
        maxItems: input.maxItems ?? DEFAULTS.maxItems,
        maxUpstreamRequests: Math.max(0, input.maxUpstreamRequests ?? DEFAULTS.maxUpstreamRequests),
        maxRetries: input.maxRetries ?? DEFAULTS.maxRetries,
        retryBaseDelayMs: input.retryBaseDelayMs ?? DEFAULTS.retryBaseDelayMs,
        retryMaxDelayMs: input.retryMaxDelayMs ?? DEFAULTS.retryMaxDelayMs,
        includeRaw: input.includeRaw ?? false,

        // READ
        listIds,
        listScrapeType: normalizeScrapeTypes(input.listScrapeType),
        maxTweetsPerList: input.maxTweetsPerList ?? DEFAULTS.maxTweetsPerList,
        maxMembersPerList: input.maxMembersPerList ?? DEFAULTS.maxMembersPerList,
        maxFollowersPerList: input.maxFollowersPerList ?? DEFAULTS.maxFollowersPerList,
        maxPagesPerList: input.maxPagesPerList ?? DEFAULTS.maxPagesPerList,
        filters: buildFilters(input),

        // MANAGE
        enableManage: input.enableManage ?? false,
        authToken: trimStr(input.authToken),
        ct0: trimStr(input.ct0),
        userProxy: buildProxy(input),
        createLists: [...flatCreateLists(input), ...arr(input.createLists)],
        addListMembers: [
            ...flatListMembers(input.addMembersListId, input.addMemberHandles),
            ...arr(input.addListMembers),
        ],
        removeListMembers: [
            ...flatListMembers(input.removeMembersListId, input.removeMemberHandles),
            ...arr(input.removeListMembers),
        ],
        updateLists: arr<UpdateListItem>(input.updateLists),
        deleteListIds: uniqueStrings(cleanStrings(input.deleteListIds)),

        maxActions:
            input.maxActions === 0 ? Number.MAX_SAFE_INTEGER : input.maxActions ?? DEFAULTS.maxActions,
        delayBetweenActionsMs: input.delayBetweenActionsMs ?? DEFAULTS.delayBetweenActionsMs,
        stopOnAuthOrProxyError: input.stopOnAuthOrProxyError ?? DEFAULTS.stopOnAuthOrProxyError,
    };
}
