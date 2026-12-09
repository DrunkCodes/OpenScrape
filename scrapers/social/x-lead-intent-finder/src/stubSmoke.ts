/**
 * Offline smoke test — exercises every discovery source with X_DATA_API_STUB=1 (no network).
 * Exit 0 on success, 1 on failure.
 */

import type { CursorBackend, CursorMap } from './cursor.js';
import type { ActorInput, DatasetRecord, LeadRecord } from './types.js';

process.env.X_DATA_API_STUB = '1';
process.env.X_DATA_API_KEY = process.env.X_DATA_API_KEY ?? 'stub';

const { createApiClient } = await import('./clients/apiClient.js');
const { runActor } = await import('./runner.js');

const input: ActorInput = {
    topicKeywords: ['CRM'],

    sourceSearch: true,
    searchQueries: ['best CRM for startups'],

    sourceHashtags: true,
    hashtags: ['CRM'],

    sourceMentions: true,
    mentionHandles: ['hubspot'],

    sourceReplies: true,
    sourceQuotes: true,
    targetTweetsOrAccounts: ['1810000000000000001', 'growth_founder'],

    sourceList: true,
    listIds: ['1234567890'],

    sourceCommunity: true,
    communityIds: ['1480000000000000001'],

    sourceTimeline: true,
    timelineHandles: ['growth_founder'],

    requireTopicMatch: true,
    matchInBio: true,
    enrichAuthor: true,
    minRelevance: 0,
};

const client = createApiClient({ maxRetries: 2, baseDelayMs: 50, maxDelayMs: 200 });

const store: CursorMap = {};
const cursorBackend: CursorBackend = {
    load: async () => store,
    save: async (map) => {
        Object.assign(store, map);
    },
};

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
    cursorBackend,
);

const leads = records.filter((r): r is LeadRecord => (r as { featureType?: string }).featureType === 'lead');
const modes = new Set(leads.map((l) => l.discoveryMode));

let failed = false;

if (summary.errors.length) {
    console.error('FAIL: run reported errors:', summary.errors);
    failed = true;
}
if (summary.leadsEmitted <= 0 || leads.length <= 0) {
    console.error('FAIL: no leads emitted');
    failed = true;
}
for (const lead of leads) {
    if (lead.relevanceScore <= 0) {
        console.error(`FAIL: lead ${lead.tweetId} has non-positive score`);
        failed = true;
    }
    if (!lead.matchedIntentCategory) {
        console.error(`FAIL: lead ${lead.tweetId} has no intent category`);
        failed = true;
    }
    if (!lead.matchedTopicKeywords.length) {
        console.error(`FAIL: lead ${lead.tweetId} matched no topic keyword`);
        failed = true;
    }
}

const expectedModes = ['search', 'hashtag', 'mentions', 'replies', 'quotes', 'list', 'community', 'timeline'];
for (const mode of expectedModes) {
    if (!modes.has(mode as LeadRecord['discoveryMode'])) {
        console.warn(`WARN: no lead from discovery mode "${mode}"`);
    }
}

if (failed) {
    console.error(`Stub smoke FAILED (${records.length} records, ${leads.length} leads)`);
    process.exit(1);
}

console.log(
    `Stub smoke PASSED (run 1) — ${leads.length} leads across [${[...modes].join(', ')}], ` +
        `${summary.tweetsExamined} tweets examined, ${summary.upstreamRequestCount} stub requests.`,
);

// Run 2: reuse the persisted cursor. Every tweet is now stale, so the actor should
// emit zero new leads and finish immediately (the incremental early-stop behaviour).
const rerunClient = createApiClient({ maxRetries: 2, baseDelayMs: 50, maxDelayMs: 200 });
const rerun = await runActor(
    input,
    rerunClient,
    async () => true,
    { info: () => {}, warning: () => {}, error: (msg) => console.error(msg) },
    cursorBackend,
);

if (rerun.errors.length) {
    console.error('FAIL: incremental rerun reported errors:', rerun.errors);
    process.exit(1);
}
if (rerun.leadsEmitted !== 0) {
    console.error(`FAIL: incremental rerun emitted ${rerun.leadsEmitted} leads, expected 0`);
    process.exit(1);
}

console.log(
    `Stub smoke PASSED (run 2, incremental) — 0 new leads, ` +
        `${rerun.tweetsExamined} tweets examined before early-stop.`,
);
process.exit(0);
