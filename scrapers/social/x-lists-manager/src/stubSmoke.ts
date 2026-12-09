/**
 * Stub smoke test — exercises READ (all scrape types + a filter pass) and
 * MANAGE (every operation) with X_DATA_API_STUB=1. No network, no real writes.
 * Exit 0 on success, 1 on failure.
 */

process.env.X_DATA_API_STUB = '1';
process.env.X_DATA_API_KEY = process.env.X_DATA_API_KEY ?? 'stub';

import type { ActorInput, DatasetRecord } from './types.js';

const { runActor } = await import('./runner.js');
const { normalizeInput } = await import('./normalizeInput.js');
const { paginateStream } = await import('./utils/streamPagination.js');

let failed = false;
function check(label: string, ok: boolean): void {
    if (!ok) {
        console.error(`FAIL: ${label}`);
        failed = true;
    }
}

// --- 1. Input normalization: targets + flat MANAGE fields --------------------
const norm = normalizeInput({
    listTargets: [
        '1234567890123456789',
        'https://x.com/i/lists/9876543210987654321',
        'https://twitter.com/i/lists/1111111111111111111',
        'not-a-list',
    ],
    listScrapeType: ['details', 'tweets'],
    enableManage: true,
    createListName: 'Flat List',
    createListPrivate: false,
    addMembersListId: '1234567890123456789',
    addMemberHandles: ['@nasa', 'spacex'],
    removeMembersListId: '1234567890123456789',
    removeMemberHandles: ['someone'],
    createLists: [{ name: 'Bulk List' }],
});

check('extracts 3 valid list ids from mixed targets', norm.listIds.length === 3);
check('drops invalid target', !norm.listIds.includes('not-a-list'));
check('flat + bulk create lists merged', norm.createLists.length === 2);
check('flat addMembers expands handles', norm.addListMembers.length === 2);
check('flat removeMembers', norm.removeListMembers.length === 1);
check('scrape types preserved', norm.listScrapeType.join(',') === 'details,tweets');

// --- 2. Full READ + MANAGE run ----------------------------------------------
const input: ActorInput = {
    listTargets: ['1234567890123456789'],
    listScrapeType: ['details', 'tweets', 'members', 'followers'],
    maxRetries: 2,
    retryBaseDelayMs: 20,
    retryMaxDelayMs: 100,
    includeRaw: true,

    enableManage: true,
    authToken: 'stub_auth_token',
    ct0: 'stub_ct0',
    userProxy: 'proxy.example.com:8080@user:pass',
    delayBetweenActionsMs: 0,
    maxActions: 0, // unlimited for the smoke test

    createLists: [{ name: 'My List', description: 'desc', isPrivate: true }],
    addListMembers: [{ listId: '1234567890123456789', username: 'nasa' }],
    removeListMembers: [{ listId: '1234567890123456789', userId: '2000000000000000002' }],
    updateLists: [{ listId: '1234567890123456789', name: 'Renamed', isPrivate: false }],
    deleteListIds: ['5555555555555555555'],
};

const records: DatasetRecord[] = [];
const summary = await runActor(
    input,
    async (record) => {
        records.push(record);
    },
    {
        info: (msg) => console.log(`[info] ${msg}`),
        warning: (msg) => console.warn(`[warn] ${msg}`),
        error: (msg) => console.error(`[error] ${msg}`),
    },
);

for (const ft of ['list_details', 'list_tweets', 'list_members', 'list_followers'] as const) {
    check(`read produced ${ft}`, (summary.recordCounts[ft] ?? 0) > 0);
}

for (const op of ['create', 'add_member', 'remove_member', 'update', 'delete'] as const) {
    check(`manage produced ${op}`, (summary.operationCounts[op] ?? 0) > 0);
}

const actions = records.filter((r) => (r as { featureType?: string }).featureType === 'list_action');
const nonSuccess = actions.filter((r) => (r as { status?: string }).status !== 'success');
check('all manage actions succeeded', nonSuccess.length === 0);
if (nonSuccess.length) {
    for (const r of nonSuccess) {
        const a = r as { operation?: string; status?: string; message?: string };
        console.error(`  ${a.operation} [${a.status}] ${a.message ?? ''}`);
    }
}

check('every row carries listId + sourceUrl', records.every((r) => {
    const row = r as Record<string, unknown>;
    return 'listId' in row && 'sourceUrl' in row && 'scrapedAt' in row && 'inputRef' in row;
}));
check('create success carries a new list id', actions.some((r) => {
    const a = r as { operation?: string; resultId?: string | null };
    return a.operation === 'create' && a.resultId === '3001357893980619073';
}));
check('run reported no errors', summary.errors.length === 0);

// --- 2b. Enriched tweet fields ----------------------------------------------
const tweets = records.filter(
    (r) => (r as { featureType?: string }).featureType === 'list_tweets',
) as Array<Record<string, unknown>>;

const retweetRow = tweets.find((t) => t.type === 'retweet');
check('retweet row present', Boolean(retweetRow));
// The retweet wrapper reports likeCount 0; the normalized row must surface the
// original tweet's engagement (4200) so ranking/filtering is meaningful.
check('retweet uses original engagement', retweetRow?.likeCount === 4200);
check('retweet exposes original author', retweetRow?.retweetedAuthorUsername === 'original_author');
check('retweet carries retweetedTweetId', retweetRow?.retweetedTweetId === '1099999999999999999');

const quoteRow = tweets.find((t) => t.type === 'quote');
check('quote exposes quoted author', quoteRow?.quotedAuthorUsername === 'quoted_author');
check('quote carries quotedTweetId', quoteRow?.quotedTweetId === '1098888888888888888');

const cardRow = tweets.find((t) => t.id === '1100000000000000001');
check('card title flattened', cardRow?.cardTitle === 'Stub card title');
check('card domain flattened', cardRow?.cardDomain === 'example.com');
check('string url normalized to expandedUrl', Boolean((cardRow?.urls as Array<{ expandedUrl?: string }> | undefined)?.some((u) => u.expandedUrl === 'https://example.com')));
check('media flags set', cardRow?.hasMedia === true && cardRow?.mediaType === 'photo');

const replyRow = tweets.find((t) => t.type === 'reply');
check('reply exposes in-reply-to username', replyRow?.inReplyToUsername === 'listauthor');

// --- 3. Filter pass: engagement + type filters ------------------------------
// minLikes 10 keeps the plain tweet (25), retweet (original 4200) and quote (12);
// excluding replies + retweets should leave just the plain tweet and the quote.
const filtered: DatasetRecord[] = [];
const filteredSummary = await runActor(
    {
        listTargets: ['1234567890123456789'],
        listScrapeType: ['tweets'],
        minLikes: 10,
        excludeReplies: true,
        excludeRetweets: true,
    },
    async (record) => {
        filtered.push(record);
    },
    { info: () => {}, warning: () => {}, error: () => {} },
);
check('filters reduce list tweets to 2', (filteredSummary.recordCounts.list_tweets ?? 0) === 2);

// --- 4. Page-cap safety valve -----------------------------------------------
// An endless-cursor feed must stop at maxPages and flag the truncation so the
// run can warn the user (never silently drop data).
let fetched = 0;
const capped = await paginateStream<number>(
    async () => {
        fetched++;
        return { data: [1, 2], pagination: { nextCursor: `c${fetched}` } };
    },
    { maxItems: 1_000_000, maxPages: 3 },
    () => {},
);
check('page cap stops at maxPages', capped.pages === 3);
check('page cap flagged as truncated', capped.hitPageCap === true);

// When the item cap is the reason (not pages), hitPageCap must stay false.
const itemCapped = await paginateStream<number>(
    async () => ({ data: [1, 2, 3, 4, 5], pagination: { nextCursor: 'more' } }),
    { maxItems: 3, maxPages: 100 },
    () => {},
);
check('item cap not mistaken for page cap', itemCapped.hitPageCap !== true);

// --- 5. Upstream request budget (global cost cap) ---------------------------
// A budget of 1 lets the first tweets page through, then stops the run and
// keeps what was collected. The stub tweets feed has a 2nd (cursor) page.
const budgetRead: DatasetRecord[] = [];
const budgetReadSummary = await runActor(
    { listTargets: ['1234567890123456789'], listScrapeType: ['tweets'], maxUpstreamRequests: 1 },
    async (record) => {
        budgetRead.push(record);
    },
    { info: () => {}, warning: () => {}, error: () => {} },
);
check('read budget stops run early', budgetReadSummary.stoppedEarly === true);
check('read budget capped upstream requests at 1', budgetReadSummary.upstreamRequestCount === 1);
check('read budget kept first-page tweets', (budgetReadSummary.recordCounts.list_tweets ?? 0) > 0);

// Manage: budget of 1 lets the create through, then stops before the next call.
const budgetManageSummary = await runActor(
    {
        listScrapeType: [],
        maxUpstreamRequests: 1,
        enableManage: true,
        authToken: 'stub_auth_token',
        ct0: 'stub_ct0',
        userProxy: 'proxy.example.com:8080@user:pass',
        maxActions: 0,
        delayBetweenActionsMs: 0,
        createLists: [{ name: 'Budget List' }],
        addListMembers: [{ listId: '1234567890123456789', username: 'nasa' }],
    },
    async () => {},
    { info: () => {}, warning: () => {}, error: () => {} },
);
check('manage budget stops run early', budgetManageSummary.stoppedEarly === true);
check('manage budget capped upstream requests at 1', budgetManageSummary.upstreamRequestCount === 1);
check('manage budget let the first action through', (budgetManageSummary.operationCounts.create ?? 0) === 1);

// --- 6. Free-plan paywall ----------------------------------------------------
// Gate decision from injected platform env vars + block/limit enforcement.
const { resolvePaywall, UPGRADE_MESSAGE } = await import('./utils/paywall.js');

const PAYWALL_ENV_KEYS = ['APIFY_USER_IS_PAYING', 'APIFY_USER_PRICING_TIER', 'FREE_TIER_MODE', 'FREE_TIER_MAX_ITEMS', 'FREE_TIER_MAX_USERS_PER_ACCOUNT'] as const;
const savedPaywallEnv = new Map(PAYWALL_ENV_KEYS.map((k) => [k, process.env[k]]));
function setPaywallEnv(values: Record<string, string | undefined>): void {
    for (const key of PAYWALL_ENV_KEYS) {
        if (values[key] === undefined) delete process.env[key];
        else process.env[key] = values[key] as string;
    }
}

// Local dev / non-platform: neither var present → not gated.
setPaywallEnv({});
const localGate = resolvePaywall();
check('local dev: not detected', localGate.detected === false);
check('local dev: not blocked / not limited', localGate.blocked === false && localGate.limited === false);

// Paying user: IS_PAYING wins over the tier, case-insensitive truthy parsing.
setPaywallEnv({ APIFY_USER_IS_PAYING: 'TRUE' });
check('paying: IS_PAYING=TRUE is paying', resolvePaywall().isPaying === true);
setPaywallEnv({ APIFY_USER_IS_PAYING: 'yes', APIFY_USER_PRICING_TIER: 'FREE' });
check('paying: IS_PAYING=yes beats tier FREE', resolvePaywall().isPaying === true);

// Tier fallback when IS_PAYING absent.
setPaywallEnv({ APIFY_USER_PRICING_TIER: 'BRONZE' });
const bronze = resolvePaywall();
check('tier BRONZE counts as paying', bronze.isPaying === true && bronze.pricingTier === 'BRONZE');
setPaywallEnv({ APIFY_USER_PRICING_TIER: 'free' });
check('tier free (any case) is not paying', resolvePaywall().isPaying === false);

// Free user, default mode = block.
setPaywallEnv({ APIFY_USER_IS_PAYING: 'false', APIFY_USER_PRICING_TIER: 'FREE' });
const blockedGate = resolvePaywall();
check('free user default mode blocks', blockedGate.detected === true && blockedGate.blocked === true && blockedGate.mode === 'block');
check('free user is not "limited"', blockedGate.limited === false);

// limit mode with owner-tuned caps.
setPaywallEnv({
    APIFY_USER_IS_PAYING: 'false',
    FREE_TIER_MODE: 'limit',
    FREE_TIER_MAX_ITEMS: '2',
    FREE_TIER_MAX_USERS_PER_ACCOUNT: '1',
});
const limitedGate = resolvePaywall();
check('limit mode detected', limitedGate.blocked === false && limitedGate.limited === true);
check('limit caps parsed from env', limitedGate.maxItems === 2 && limitedGate.maxUsersPerAccount === 1);

// Block enforcement through runActor: zero records, graceful stop, gate in summary.
setPaywallEnv({ APIFY_USER_IS_PAYING: 'false', APIFY_USER_PRICING_TIER: 'FREE', FREE_TIER_MODE: 'block' });
const blockedRun = await runActor(
    { listTargets: ['1234567890123456789'], listScrapeType: ['details', 'tweets'] },
    async () => {
        throw new Error('blocked run must not push any record');
    },
    { info: () => {}, warning: () => {}, error: (msg) => console.warn(`[warn] ${msg}`) },
    blockedGate,
);
check('blocked run pushed nothing', blockedRun.recordsPushed === 0);
check('blocked run stopped early and gracefully', blockedRun.stoppedEarly === true && blockedRun.errors.length === 0);
check('blocked run exposes paywall in summary', blockedRun.paywall?.blocked === true);

// Limit-mode enforcement through runActor: sample cap respected, flagged in summary.
let limitedRecords = 0;
const limitedRun = await runActor(
    {
        listTargets: ['1234567890123456789'],
        listScrapeType: ['tweets'],
        maxTweetsPerList: 0,
        maxUpstreamRequests: 1,
    },
    async () => {
        limitedRecords++;
    },
    { info: () => {}, warning: () => {}, error: () => {} },
    limitedGate,
);
check('limit mode capped records to maxItems', limitedRun.recordsPushed === Math.min(2, limitedRecords) && limitedRecords <= 2);
check('limit mode flagged freeTierCapped', limitedRun.freeTierCapped === true);
check('limit mode kept partial data', limitedRecords > 0);

// Paying users are untouched: same input runs to completion.
setPaywallEnv({ APIFY_USER_IS_PAYING: 'true' });
const payingRun = await runActor(
    { listTargets: ['1234567890123456789'], listScrapeType: ['details'] },
    async () => {},
    { info: () => {}, warning: () => {}, error: () => {} },
    resolvePaywall(),
);
check('paying run unaffected', payingRun.recordsPushed > 0 && payingRun.freeTierCapped !== true);

check('upgrade message exists', UPGRADE_MESSAGE.includes('Upgrade to a paid Apify plan'));

for (const [key, value] of savedPaywallEnv) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
}

if (failed) {
    console.error(`\nStub smoke FAILED (${records.length} records in main run)`);
    process.exit(1);
}

console.log(
    `\nStub smoke PASSED — ${records.length} records, ${summary.upstreamRequestCount} stub requests, ` +
        `modes: ${summary.mode.join(', ')}`,
);
process.exit(0);
