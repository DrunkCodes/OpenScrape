/**
 * Stub smoke test — exercises every action type with X_DATA_API_STUB=1.
 * Exit 0 on success, 1 on failure.
 */

import type { ActionType, ActorInput, ActionResult } from './types.js';

process.env.X_DATA_API_STUB = '1';
process.env.X_DATA_API_KEY = process.env.X_DATA_API_KEY ?? 'stub';

const { runActor } = await import('./runner.js');
const { normalizeInput } = await import('./normalizeInput.js');

// --- Flat-field merge check: simple form fields should become internal items ---
const flat = normalizeInput({
    postText: 'flat post',
    postMediaUrls: ['https://example.com/flat.jpg'],
    replyToTweet: 'https://x.com/nasa/status/1000000000000000001',
    replyText: 'flat reply',
    quoteTweet: '1000000000000000001',
    quoteUsername: '@nasa',
    quoteText: 'flat quote',
    newListName: 'Flat List',
    addMembersListId: '3001357893980619073',
    addMemberUsernames: ['@nasa', 'spacex'],
    removeMembersListId: '3001357893980619073',
    removeMemberUsernames: ['someone'],
    communityId: '9009992521909111324',
    communityPostText: 'flat community post',
    // Advanced arrays should still stack on top of the flat items.
    createPosts: [{ text: 'bulk post' }],
});

const flatChecks: Array<[string, boolean]> = [
    ['flat createPosts merged', flat.createPosts.length === 2 && flat.createPosts[0]?.text === 'flat post'],
    ['flat reply routed to URL', flat.replies.length === 1 && flat.replies[0]?.tweetUrl?.includes('status/') === true],
    ['flat quote routed to ID', flat.quotes.length === 1 && flat.quotes[0]?.tweetId === '1000000000000000001'],
    ['flat quote strips @', flat.quotes[0]?.quotedUsername === 'nasa'],
    ['flat createLists', flat.createLists.length === 1 && flat.createLists[0]?.name === 'Flat List'],
    ['flat addListMembers expands usernames', flat.addListMembers.length === 2],
    ['flat removeListMembers', flat.removeListMembers.length === 1],
    ['flat communityPosts', flat.communityPosts.length === 1 && flat.communityPosts[0]?.communityId === '9009992521909111324'],
];

let flatFailed = false;
for (const [label, ok] of flatChecks) {
    if (!ok) {
        console.error(`FAIL (flat): ${label}`);
        flatFailed = true;
    }
}
if (flatFailed) {
    console.error('Flat-field merge check FAILED');
    process.exit(1);
}
console.log('Flat-field merge check PASSED');

const input: ActorInput = {
    delayBetweenActionsMs: 0,
    maxActions: 0, // unlimited for the smoke test
    maxRetries: 2,
    retryBaseDelayMs: 50,
    retryMaxDelayMs: 200,
    includeRaw: true,

    authToken: 'stub_auth_token',
    userProxy: 'proxy.example.com:8080@user:pass',

    enablePosts: true,
    createPosts: [{ text: 'hello world' }, { text: 'with media', mediaUrls: ['https://example.com/a.jpg'] }],
    replies: [{ tweetId: '1000000000000000001', text: 'nice' }],
    quotes: [{ tweetId: '1000000000000000001', quotedUsername: 'nasa', text: 'look' }],
    deleteTweetIds: ['1000000000000000009'],

    enableEngagement: true,
    likeTweetIds: ['1000000000000000001'],
    unlikeTweetIds: ['1000000000000000002'],
    retweetTweetIds: ['1000000000000000003'],
    unretweetTweetIds: ['1000000000000000004'],
    bookmarkTweetIds: ['1000000000000000005'],
    unbookmarkTweetIds: ['1000000000000000006'],
    followUserIds: ['2000000000000000001'],
    followUsernames: ['nasa'],
    unfollowUserIds: ['2000000000000000002'],
    unfollowUsernames: ['spacex'],

    enableProfile: true,
    profileName: 'Stub User',
    profileBio: 'testing',
    avatarUrl: 'https://example.com/avatar.jpg',
    bannerUrl: 'https://example.com/banner.jpg',

    enableLists: true,
    createLists: [{ name: 'My List', description: 'desc', isPrivate: true }],
    addListMembers: [{ listId: '3001357893980619073', username: 'nasa' }],
    removeListMembers: [{ listId: '3001357893980619073', userId: '2000000000000000002' }],

    enableCommunities: true,
    communityPosts: [{ communityId: '9009992521909111324', text: 'community hello' }],
    communityReplies: [{ communityId: '9009992521909111324', tweetId: '1000000000000000001', text: 'reply' }],
    communityQuotes: [
        { communityId: '9009992521909111324', tweetId: '1000000000000000001', quotedUsername: 'nasa', text: 'quote' },
    ],
    joinCommunityIds: ['9009992521909111324'],
    leaveCommunityIds: ['9009992521909111325'],
};

const records: ActionResult[] = [];

const summary = await runActor(
    input,
    async (record) => {
        records.push(record);
        return true;
    },
    {
        info: (msg) => console.log(`[info] ${msg}`),
        warning: (msg) => console.warn(`[warn] ${msg}`),
        error: (msg) => console.error(`[error] ${msg}`),
    },
);

const expected: ActionType[] = [
    'create_post',
    'reply',
    'quote',
    'delete_post',
    'like',
    'unlike',
    'retweet',
    'unretweet',
    'bookmark',
    'unbookmark',
    'follow',
    'unfollow',
    'update_profile',
    'update_avatar',
    'update_banner',
    'create_list',
    'add_list_member',
    'remove_list_member',
    'community_post',
    'community_reply',
    'community_quote',
    'join_community',
    'leave_community',
];

let failed = false;

for (const key of expected) {
    const count = summary.actionTypeCounts[key] ?? 0;
    if (count <= 0) {
        console.error(`FAIL: action "${key}" produced 0 records`);
        failed = true;
    }
}

const nonSuccess = records.filter((r) => r.status !== 'success');
if (nonSuccess.length) {
    console.error('FAIL: some actions did not succeed:');
    for (const r of nonSuccess) console.error(`  ${r.actionType} [${r.status}] ${r.message ?? ''}`);
    failed = true;
}

if (summary.errors.length) {
    console.error('FAIL: run reported errors:', summary.errors);
    failed = true;
}

if (failed) {
    console.error(`Stub smoke FAILED (${records.length} total records)`);
    process.exit(1);
}

console.log(`Stub smoke PASSED — ${records.length} records, ${summary.upstreamRequestCount} stub requests`);
process.exit(0);
