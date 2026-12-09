/**
 * Offline smoke test — exercises the paywall, validation, and summary logic
 * against a stubbed client. No network access, no credentials, no real data.
 *
 * Run: npm run smoke
 */

import type { ActorInput, DatasetRecord } from './types.js';
import type { SgwClient } from './client/sgwClient.js';
import { runActor } from './runner.js';
import { applyFreeTier, getPaywall } from './utils/paywall.js';

const failures: string[] = [];

function check(name: string, condition: boolean, detail = ''): void {
    if (condition) {
        console.log(`  ✓ ${name}`);
    } else {
        console.error(`  ✗ ${name}${detail ? ` — ${detail}` : ''}`);
        failures.push(name);
    }
}

// ─── Paywall unit checks ─────────────────────────────────────────

console.log('\n[1] Paywall detection logic');

delete process.env.APIFY_USER_IS_PAYING;
delete process.env.APIFY_USER_PRICING_TIER;
delete process.env.FREE_TIER_MODE;
delete process.env.FREE_TIER_MAX_ITEMS;

let pw = getPaywall();
check('local dev (no env vars) → not detected', pw.detected === false);

let applied = applyFreeTier(1000);
check('local dev → no cap', applied.limited === false && applied.blocked === false && applied.effectiveMaxItems === 1000);

process.env.APIFY_USER_IS_PAYING = 'true';
pw = getPaywall();
check('paying flag true → isPaying', pw.detected === true && pw.isPaying === true);
applied = applyFreeTier(1000);
check('paying → no cap', applied.limited === false && applied.effectiveMaxItems === 1000);
delete process.env.APIFY_USER_IS_PAYING;

process.env.APIFY_USER_IS_PAYING = 'false';
process.env.APIFY_USER_PRICING_TIER = 'FREE';
pw = getPaywall();
check('free user detected', pw.detected === true && pw.isPaying === false);
applied = applyFreeTier(1000);
check(
    'free limit mode → capped at 2',
    applied.limited === true && applied.blocked === false && applied.effectiveMaxItems === 2,
    `got ${JSON.stringify(applied)}`,
);
check('paywall summary exposes freeTierMaxItems=2', applied.freeTierMaxItems === 2);

process.env.FREE_TIER_MAX_ITEMS = '5';
applied = applyFreeTier(1000);
check('FREE_TIER_MAX_ITEMS override honored', applied.effectiveMaxItems === 5);
delete process.env.FREE_TIER_MAX_ITEMS;

process.env.FREE_TIER_MODE = 'block';
applied = applyFreeTier(1000);
check('block mode → blocked, zero results', applied.blocked === true && applied.effectiveMaxItems === 0);
process.env.FREE_TIER_MODE = 'limit';

process.env.APIFY_USER_IS_PAYING = '1';
pw = getPaywall();
check('flag "1" counts as paying', pw.isPaying === true);
process.env.APIFY_USER_IS_PAYING = 'YES';
pw = getPaywall();
check('flag "YES" (case-insensitive) counts as paying', pw.isPaying === true);
delete process.env.APIFY_USER_IS_PAYING;
delete process.env.APIFY_USER_PRICING_TIER;

process.env.APIFY_USER_PRICING_TIER = 'BRONZE';
pw = getPaywall();
check('tier BRONZE (no flag) → paying', pw.isPaying === true);
delete process.env.APIFY_USER_PRICING_TIER;

// ─── Runner flow with stubbed client ─────────────────────────────

console.log('\n[2] Runner with stubbed client (free user, limit mode)');

process.env.APIFY_USER_IS_PAYING = 'false';
process.env.APIFY_USER_PRICING_TIER = 'FREE';

const stubRecords: DatasetRecord[] = [];
const counters = { post: 0, get: 0 };
/** Pages served per keyword before the stub runs dry. */
let pagesPerKeyword = 1;

function makeStubClient(): SgwClient {
    const fakeItem = {
        itemId: 90001,
        title: 'Vintage 90s Carhartt Detroit Jacket',
        currentPrice: 45,
        buyNowPrice: 90,
        estimatedRetailPrice: 180,
        numBids: 2,
        views: 120,
        sellerId: 2,
        remainingTime: '45m',
        startTime: new Date(Date.now() - 3_600_000).toISOString(),
    };
    const stub = {
        postJsonWithSession: async () => {
            counters.post += 1;
            if (counters.post > pagesPerKeyword * 2) return { searchResultItemList: [] };
            const base = counters.post * 100;
            return {
                searchResultItemList: [
                    { ...fakeItem, itemId: base + 1 },
                    { ...fakeItem, itemId: base + 2 },
                    { ...fakeItem, itemId: base + 3 },
                ],
            };
        },
        getJson: async () => {
            counters.get += 1;
            return {
                itemId: 90001,
                title: 'Vintage 90s Carhartt Detroit Jacket',
                description: '<p><strong>Title</strong>: Carhartt Jacket</p><p><strong>Condition</strong>: Pre-owned - Good</p><p><strong>Brand</strong>: Carhartt</p><p><strong>Size</strong>: L</p>',
                keyWords: 'Carhartt,vintage,workwear',
                imageServer: 'https://img.example/production/',
                imageUrlString: '1\\a.jpg;2\\b.jpg',
                currentPrice: 45,
                buyNowPrice: 90,
                numberOfBids: 2,
                shippingPrice: 0,
                noCombineShipping: false,
                listingType: 0,
                sellerLandingPageName: 'Milwaukee',
            };
        },
    } as unknown as SgwClient;
    return stub;
}

const input: ActorInput = {
    enableListingSearch: true,
    searchKeywords: ['carhartt detroit jacket', 'vintage 90s levis 501'],
    searchMaxResults: 10,
};

const summary = await runActor(
    input,
    makeStubClient(),
    async (record) => {
        stubRecords.push(record);
        return true;
    },
    {
        info: (msg) => console.log(`    [info] ${msg}`),
        warning: (msg) => console.log(`    [warn] ${msg}`),
        error: (msg) => console.log(`    [error] ${msg}`),
    },
);

check(
    'free run capped at 2 records',
    stubRecords.length === 2,
    `got ${stubRecords.length}`,
);
check('summary flags limited', summary.paywall.limited === true);
check('summary paywall object has required fields', 
    typeof summary.paywall.detected === 'boolean'
    && typeof summary.paywall.isPaying === 'boolean'
    && typeof summary.paywall.limited === 'boolean'
    && typeof summary.paywall.blocked === 'boolean'
    && 'freeTierMaxItems' in summary.paywall,
);
check('summary pricingTier is FREE', summary.paywall.pricingTier === 'FREE');

// ─── Paying user: full output ────────────────────────────────────

console.log('\n[3] Runner with stubbed client (paying user)');

process.env.APIFY_USER_IS_PAYING = 'true';
delete process.env.APIFY_USER_PRICING_TIER;
counters.post = 0;
counters.get = 0;
pagesPerKeyword = 1;
stubRecords.length = 0;

const payingSummary = await runActor(
    input,
    makeStubClient(),
    async (record) => {
        stubRecords.push(record);
        return true;
    },
    {
        info: (msg) => console.log(`    [info] ${msg}`),
        warning: (msg) => console.log(`    [warn] ${msg}`),
        error: (msg) => console.log(`    [error] ${msg}`),
    },
);

check(
    'paying run not capped (6 stub records across 2 keywords)',
    stubRecords.length === 6,
    `got ${stubRecords.length}`,
);
check('paying summary not limited', payingSummary.paywall.limited === false && payingSummary.paywall.blocked === false);
check('paying summary isPaying', payingSummary.paywall.isPaying === true);

// ─── Enriched search row is one merged row ───────────────────────

console.log('\n[4] Enrichment merges into the same row');

delete process.env.APIFY_USER_IS_PAYING;
delete process.env.APIFY_USER_PRICING_TIER;
counters.post = 0;
counters.get = 0;
pagesPerKeyword = 1;
stubRecords.length = 0;

await runActor(
    { ...input, searchFetchFullDetails: true, searchKeywords: ['carhartt detroit jacket'] },
    makeStubClient(),
    async (record) => {
        stubRecords.push(record);
        return true;
    },
    {
        info: () => undefined,
        warning: (msg) => console.log(`    [warn] ${msg}`),
        error: (msg) => console.log(`    [error] ${msg}`),
    },
);

const searchRows = stubRecords.filter((r) => r.featureType === 'listing_search');
check('one row per product even when enriching', searchRows.length === 3, `got ${searchRows.length}`);
const enriched = searchRows[0] as { detailsFetched?: boolean; fullDescription?: string | null; imageUrls?: string[] };
check('enriched row has detailsFetched=true', enriched.detailsFetched === true);
check('enriched row carries full description', Boolean(enriched.fullDescription));
check(
    'enriched row carries gallery images',
    Array.isArray(enriched.imageUrls) && enriched.imageUrls.length === 2,
    `got ${JSON.stringify(enriched.imageUrls)}`,
);

// ─── Transient empty page → keyword recovered ───────────────────

console.log('\n[5] Transient empty page is retried, keyword still delivers');

let retryCalls = 0;
const retryStubRecords: DatasetRecord[] = [];
const retryStub = {
    postJsonWithSession: async () => {
        retryCalls += 1;
        if (retryCalls === 1) return { searchResultItemList: [] }; // transient blank
        const base = retryCalls * 100;
        return {
            searchResultItemList: [
                { itemId: base + 1, title: 'Vintage 90s Levis 501', currentPrice: 30 },
                { itemId: base + 2, title: 'Patagonia fleece', currentPrice: 25 },
                { itemId: base + 3, title: 'Carhartt detroit jacket', currentPrice: 45 },
            ],
        };
    },
    getJson: async () => ({ itemId: 1, description: 'x' }),
} as unknown as SgwClient;

await runActor(
    { enableListingSearch: true, searchKeywords: ['kw one', 'kw two'], searchMaxResults: 3 },
    retryStub,
    async (record) => {
        retryStubRecords.push(record);
        return true;
    },
    { info: () => undefined, warning: () => undefined, error: () => undefined },
);

check(
    'both keywords deliver despite the blank first page (3 records each)',
    retryStubRecords.length === 6,
    `got ${retryStubRecords.length}`,
);

console.log('\n──────────────────────────────');
if (failures.length) {
    console.error(`SMOKE TEST FAILED — ${failures.length} check(s): ${failures.join(', ')}`);
    process.exit(1);
}
console.log('SMOKE TEST PASSED — all checks green');
process.exit(0);
