/**
 * Stub smoke test — exercises all 15 features with X_DATA_API_STUB=1.
 * Exit 0 on success, 1 on failure.
 */

import type { ActorInput, DatasetRecord } from './types.js';

process.env.X_DATA_API_STUB = '1';
process.env.X_DATA_API_KEY = process.env.X_DATA_API_KEY ?? 'stub';

const { createApiClient } = await import('./clients/apiClient.js');
const { runActor } = await import('./runner.js');

const input: ActorInput = {
    enableSearch: true,
    searchTerms: ['ai'],
    searchMaxResultsPerQuery: 5,

    enableUserProfiles: true,
    profileUsernames: ['nasa'],

    enableUserTweets: true,
    timelineUserIds: ['2000000000000000001'],

    enableTweetDetails: true,
    tweetIds: ['1000000000000000001'],

    enableEngagers: true,
    engagerTweetIds: ['1000000000000000001'],
    engagerType: 'both',

    enableNetwork: true,
    networkUserIds: ['2000000000000000001'],
    networkType: 'followers',
    networkMaxUsers: 10,

    enableFriendship: true,
    friendshipPairs: [{ subjectId: '2000000000000000001', targetId: '2000000000000000002' }],

    enableLists: true,
    listIds: ['1234567890'],
    listScrapeType: ['details', 'tweets'],

    enableCommunities: true,
    communityIds: ['1234567890'],
    communitySearchQueries: ['saas'],
    communityScrapeType: ['details', 'search'],

    enableSpaces: true,
    spaceIds: ['space_stub'],

    enableTranslate: true,
    translateTweetIds: ['1000000000000000001'],

    enableScrapeByUrl: true,
    scrapeUrls: ['https://x.com/nasa'],

    enableNotifications: true,
    enableAnalytics: true,
    enableDmInbox: true,
    authToken: 'stub_auth_token',
    ct0: 'stub_ct0',
    userProxy: 'proxy.example.com:8080@user:pass',

    maxItems: 200,
};

const client = createApiClient({
    maxRetries: 2,
    baseDelayMs: 100,
    maxDelayMs: 500,
});

const records: DatasetRecord[] = [];

const summary = await runActor(
    input,
    client,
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

const expectedFeatures = [
    'search',
    'user_profile',
    'user_tweets',
    'tweet_details',
    'engagers',
    'network',
    'friendship',
    'lists',
    'communities',
    'spaces',
    'translate',
    'scrape_by_url',
    'notifications',
    'analytics',
    'dm_inbox',
];

let failed = false;

for (const key of expectedFeatures) {
    const count = summary.recordCounts[key] ?? 0;
    if (count <= 0) {
        console.error(`FAIL: feature "${key}" pushed 0 records`);
        failed = true;
    }
}

if (summary.errors.length) {
    console.error('FAIL: run reported errors:', summary.errors);
    failed = true;
}

if (records.length === 0) {
    console.error('FAIL: no records pushed');
    failed = true;
}

if (failed) {
    console.error(`Stub smoke FAILED (${records.length} total records)`);
    process.exit(1);
}

console.log(`Stub smoke PASSED — ${records.length} records, ${summary.upstreamRequestCount} stub requests`);
process.exit(0);
