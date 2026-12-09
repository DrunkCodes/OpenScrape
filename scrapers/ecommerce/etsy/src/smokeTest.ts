import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { runActor, validateInput } from './runner.js';
import { normalizeInput } from './normalizeInput.js';
import { getPaywall } from './utils/paywall.js';
import { parseCatalog, parseDetails, parseShop, partialListing } from './utils/mapping.js';
import { SpendingLimitReachedError } from './utils/spendingLimit.js';
import { webhookPayload } from './utils/webhook.js';
import { safeErrorMessage } from './utils/safeLog.js';
import { proxyCountry } from './utils/proxy.js';
import { EtsyClient } from './utils/etsyClient.js';
import { mapApiListing } from './utils/etsyApi.js';
import type { ActorInput, CatalogPage, DatasetRecord, EtsyCollector, ListingRecord, ShopRecord } from './types.js';
const ENV = ['APIFY_USER_IS_PAYING', 'APIFY_USER_PRICING_TIER', 'FREE_TIER_MODE', 'FREE_TIER_MAX_ITEMS'];
async function envRun(values: Record<string, string>, fn: () => Promise<void>): Promise<void> {
    const original = Object.fromEntries(ENV.map((key) => [key, process.env[key]]));
    for (const key of ENV) delete process.env[key]; Object.assign(process.env, values);
    try { await fn(); } finally { for (const key of ENV) { if (original[key] === undefined) delete process.env[key]; else process.env[key] = original[key]; } }
}
class FixtureClient implements EtsyCollector {
    warms = 0; closes = 0; details = 0; pages = 0;
    failDetails = false; failSearch = false;
    rows = Array.from({ length: 20 }, (_v, i) => ({ ...partialListing(`https://www.etsy.com/listing/${1000 + i}/vintage-jacket`), title: `Vintage jacket ${i}`, current_price: 40 + i, currency: 'USD', status: 'available' as const }));
    async warmUp(): Promise<void> { this.warms += 1; }
    async close(): Promise<void> { this.closes += 1; }
    async searchListings(_keyword: string, _input: ActorInput, page: number): Promise<CatalogPage> {
        this.pages += 1; if (this.failSearch) throw new Error('http://private:test-password@private.invalid:10000/source?token=secret');
        const offset = _keyword ? Array.from(_keyword).reduce((n, letter) => n + letter.charCodeAt(0), 0) * 100 : 0;
        return { listings: this.rows.slice((page - 1) * 10, page * 10).map((row, index) => ({ ...row, item_id: String(Number(row.item_id) + offset),
            item_url: `https://www.etsy.com/listing/${1000 + index + offset}/vintage-jacket`, url: `https://www.etsy.com/listing/${1000 + index + offset}/vintage-jacket` })), hasMore: page < 2 };
    }
    async shopListings(_shop: string, input: ActorInput, page: number, sold = false): Promise<CatalogPage> {
        const result = await this.searchListings('', input, page);
        return { ...result, listings: result.listings.map((row) => ({ ...row, status: sold ? 'sold' : 'available', current_price: sold ? null : row.current_price })) };
    }
    async shopProfile(shop: string): Promise<ShopRecord> {
        return { featureType: 'seller_profile', recordType: 'shop', scrapedAt: new Date().toISOString(), url: `https://www.etsy.com/shop/${shop}`, detailsFetched: true,
            seller_shop_name: shop, seller_id: null, display_name: shop, description: null, location: null, avatar_url: null,
            rating: null, review_count: null, total_sales: null, total_listings: null, admirers: null, member_since: null };
    }
    async listingDetails(url: string): Promise<ListingRecord> {
        this.details += 1; if (this.failDetails) throw new Error('private:test-password@private.invalid');
        return { ...partialListing(url), description: 'Full details', detailsFetched: true };
    }
}
function logger(): { messages: string[]; info: (s: string) => void; warning: (s: string) => void; error: (s: string) => void } {
    const messages: string[] = []; return { messages, info: (s) => messages.push(s), warning: (s) => messages.push(s), error: (s) => messages.push(s) };
}
async function collect(input: ActorInput, client = new FixtureClient()): Promise<{ summary: Awaited<ReturnType<typeof runActor>>; rows: DatasetRecord[]; logs: ReturnType<typeof logger> }> {
    const rows: DatasetRecord[] = []; const logs = logger();
    const summary = await runActor(input, client, async (row) => { rows.push(row); return true; }, logs);
    return { summary, rows, logs };
}
const SEARCH: ActorInput = { searchKeywords: ['vintage jacket'], searchMaxResults: 10 };
test('local demo has useful defaults and stays ungated', async () => envRun({}, async () => {
    const client = new FixtureClient(); const { summary, rows } = await collect({}, client);
    assert.equal(rows.length, 30); assert.equal(summary.paywall.detected, false); assert.equal(client.details, 0); assert.equal(client.warms, 1); assert.equal(client.closes, 1);
}));
test('free trial cap is shared across parallel enrichment and features', async () => envRun({ APIFY_USER_IS_PAYING: 'false', APIFY_USER_PRICING_TIER: 'FREE' }, async () => {
    const { summary, rows, logs } = await collect({ ...SEARCH, searchFetchFullDetails: true, enableSellerProfile: true, sellerShopNames: ['DemoShop'] });
    assert.equal(rows.length, 2); assert.equal(summary.totalPushed, 2); assert.equal(summary.paywall.limited, true); assert.equal(summary.paywall.freeTierMaxItems, 2);
    assert.match(logs.messages.join(' '), /Upgrade/); assert.equal(summary.spendingLimitReached, false);
}));
test('paying variants and paid tier fallback return full requested volume', async () => {
    const cases: Record<string, string>[] = [{ APIFY_USER_IS_PAYING: 'true' }, { APIFY_USER_IS_PAYING: 'YeS' }, { APIFY_USER_IS_PAYING: '1' }, { APIFY_USER_IS_PAYING: 'false', APIFY_USER_PRICING_TIER: 'GOLD' }];
    for (const values of cases) {
        await envRun(values, async () => { const { summary, rows, logs } = await collect(SEARCH); assert.equal(rows.length, 10); assert.equal(summary.paywall.isPaying, true); assert.ok(logs.messages.includes('Paying user — full output.')); });
    }
});
test('block mode validates before stopping and never initializes collection', async () => envRun({ APIFY_USER_IS_PAYING: 'false', APIFY_USER_PRICING_TIER: 'FREE', FREE_TIER_MODE: 'block' }, async () => {
    const client = new FixtureClient(); const { summary, rows } = await collect(SEARCH, client);
    assert.equal(rows.length, 0); assert.equal(summary.paywall.blocked, true); assert.equal(client.warms, 0);
    await assert.rejects(collect({ ...SEARCH, searchKeywords: [] }, client), /Listing Search/);
}));
test('unknown present platform payment values stay gated', async () => envRun({ APIFY_USER_IS_PAYING: 'unknown' }, async () => { assert.equal(getPaywall().detected, true); assert.equal((await collect(SEARCH)).rows.length, 2); }));
test('every enabled checkbox requires its own fields, even with other features enabled', () => {
    const cases: [ActorInput, RegExp][] = [
        [{ searchKeywords: [], enableSellerProfile: true, sellerShopNames: ['Demo'] }, /Listing Search/],
        [{ enableListingDetails: true }, /Listing Details/], [{ enableSellerListings: true }, /Shop Inventory/],
        [{ enableSellerProfile: true }, /Seller Profile/], [{ enableSoldHistory: true }, /Sold History/], [{ enableScrapeByUrl: true }, /Scrape By URL/],
        [{ enableListingSearch: false }, /at least one/], [{ searchMaxResults: 0 }, /searchMaxResults/],
        [{ listingUrls: ['https://etsy.com.evil.invalid/listing/123'] }, /listingUrls/],
        [{ webhookUrl: 'https://private:credential@example.com' }, /webhookUrl/],
    ];
    for (const [input, expected] of cases) assert.throws(() => validateInput(normalizeInput(input)), expected);
    assert.equal(proxyCountry('UK'), 'GB');
});
test('enrichment stays in place and network failure preserves every search card', async () => envRun({}, async () => {
    const client = new FixtureClient(); client.failDetails = true;
    const { rows } = await collect({ ...SEARCH, searchFetchFullDetails: true }, client);
    assert.equal(rows.length, 10); assert.ok(rows.every((row) => !row.detailsFetched && row.recordType === 'listing' && row.title));
    client.failDetails = false;
    const enriched = (await collect({ ...SEARCH, searchFetchFullDetails: true }, client)).rows;
    assert.equal(enriched.length, 10); assert.ok(enriched.every((row) => row.detailsFetched && row.featureType === 'listing_search'));
}));
test('listing, shop, sold and direct URL features map to native row types', async () => envRun({}, async () => {
    const { rows } = await collect({ enableListingSearch: false, enableListingDetails: true, listingIds: ['1000'], enableSellerListings: true,
        enableSellerProfile: true, enableSoldHistory: true, sellerShopNames: ['DemoShop'], sellerMaxListings: 2, soldMaxItems: 2,
        enableScrapeByUrl: true, scrapeUrls: ['https://www.etsy.com/shop/DemoShop', 'https://www.etsy.com/shop/DemoShop/sold'], scrapeMaxResults: 2 });
    assert.equal(rows.length, 8); assert.equal(rows.filter((row) => row.featureType === 'seller_profile').length, 1);
    assert.ok(rows.filter((row) => row.featureType === 'sold_history').every((row) => row.recordType === 'listing' && row.status === 'sold' && row.current_price === null));
}));
test('final successful spend-cap row counts; already exhausted budget writes zero', async () => envRun({}, async () => {
    let writes = 0;
    const summary = await runActor({ ...SEARCH, searchFetchFullDetails: true }, new FixtureClient(), async () => { writes += 1; return false; }, logger());
    assert.equal(writes, 1); assert.equal(summary.totalPushed, 1); assert.equal(summary.spendingLimitReached, true);
    const empty = await runActor(SEARCH, new FixtureClient(), async () => { throw new SpendingLimitReachedError(); }, logger());
    assert.equal(empty.totalPushed, 0); assert.equal(empty.spendingLimitReached, true);
}));
test('write failures are not treated as successful writes or spending limits', async () => envRun({}, async () => {
    const summary = await runActor(SEARCH, new FixtureClient(), async () => { throw new Error('sensitive-storage-failure'); }, logger());
    assert.equal(summary.totalPushed, 0); assert.equal(summary.spendingLimitReached, false); assert.equal(summary.failedTasks, 1);
}));
test('simulated collection failure emits only sanitized text', async () => envRun({}, async () => {
    const client = new FixtureClient(); client.failSearch = true; const { summary, logs } = await collect(SEARCH, client);
    assert.equal(summary.failedTasks, 1); assert.ok(logs.messages.includes('Temporary network issue while fetching details'));
    assert.doesNotMatch(logs.messages.join(' '), /private\.invalid|test-password|token=|http:/);
    assert.equal(safeErrorMessage(new Error('secret')), 'Temporary network issue while fetching details');
}));
test('client connection initialization failure is sanitized and closes cleanly', async () => envRun({}, async () => {
    const client = new EtsyClient({ getProxyUrl: async () => { throw new Error('http://private:credential@private.invalid:10000'); } });
    const logs = logger(); const summary = await runActor(SEARCH, client, async () => true, logs);
    assert.equal(summary.failedTasks, 1); assert.equal(summary.totalPushed, 0);
    assert.doesNotMatch(logs.messages.join(' '), /private\.invalid|credential|http:/);
}));
test('a dropped live connection emits sanitized errors without connection details', async () => envRun({}, async () => {
    // Bind then release a port so the proxy target refuses immediately (no hanging socket).
    const probe = createServer(); probe.listen(0, '127.0.0.1'); await once(probe, 'listening');
    const address = probe.address(); assert.ok(address && typeof address !== 'string');
    const { port } = address; await new Promise<void>((resolve) => probe.close(() => resolve()));
    const client = new EtsyClient({ getProxyUrl: async () => `http://private:test-password@127.0.0.1:${port}` });
    const logs = logger(); const summary = await runActor(SEARCH, client, async () => true, logs);
    assert.equal(summary.failedTasks, 1); assert.equal(summary.totalPushed, 0);
    assert.ok(logs.messages.includes('Temporary network issue while fetching details'));
    assert.doesNotMatch(logs.messages.join(' '), /127\.0\.0\.1|test-password|CONNECT|ECONN|REFUSED|http:/);
}));
test('JSON and Slack notifications arrive after saved rows; failed deliveries do not stop collection', async () => envRun({}, async () => {
    const payloads: unknown[] = [];
    const server = createServer(async (req, res) => {
        let body = ''; for await (const chunk of req) body += String(chunk);
        payloads.push(JSON.parse(body)); res.writeHead(req.url === '/fail' ? 500 : 200); res.end('done');
    });
    server.listen(0, '127.0.0.1'); await once(server, 'listening'); const address = server.address(); assert.ok(address && typeof address !== 'string');
    try {
        for (const format of ['json', 'slack'] as const) {
            const { rows, summary } = await collect({ ...SEARCH, searchMaxResults: 1, webhookUrl: `http://127.0.0.1:${address.port}/ok`, webhookFormat: format });
            assert.equal(summary.totalPushed, 1); assert.deepEqual(payloads.at(-1), webhookPayload(rows[0], format));
        }
        const { summary, logs } = await collect({ ...SEARCH, searchMaxResults: 1, webhookUrl: `http://127.0.0.1:${address.port}/fail` });
        assert.equal(summary.totalPushed, 1); assert.match(logs.messages.join(' '), /Webhook delivery failed/);
    } finally { server.closeAllConnections(); await new Promise<void>((resolve) => server.close(() => resolve())); }
}));
test('structured and card mappings retain actual currency and omit raw data', () => {
    const body = `<script type="application/ld+json">${JSON.stringify({ '@type': 'ItemList', itemListElement: [{ item: { name: 'Vintage Jacket', url: 'https://www.etsy.com/listing/123/jacket?tracking=secret', brand: { name: 'VintageShop' }, offers: { price: '50', priceCurrency: 'GBP' }, image: 'https://i.etsystatic.com/image.jpg' } }] })}</script>`;
    const rows = parseCatalog(body, 'https://www.etsy.com/market/jacket').listings;
    assert.equal(rows.length, 1); assert.equal(rows[0].currency, 'GBP'); assert.equal(rows[0].seller_shop_name, 'VintageShop'); assert.ok(!rows[0].url.includes('?'));
    const product = parseDetails(`<script type="application/ld+json">${JSON.stringify({ '@type': 'Product', name: 'Jacket', description: 'A coat', offers: { price: 5, priceCurrency: 'USD' }, image: ['one', 'two'] })}</script>`, 'https://www.etsy.com/listing/123/jacket');
    assert.equal(product.detailsFetched, true); assert.equal(product.description, 'A coat');
    const shop = parseShop(`<h1>Demo</h1><p>25 Sales All 10 On sale 10 3 Admirers On Etsy since 2020</p><script type="application/ld+json">{"@type":"Organization","name":"Demo","location":"London","aggregateRating":{"ratingValue":4.5,"reviewCount":8}}</script>`, 'Demo', 'https://www.etsy.com/shop/Demo');
    assert.equal(shop.total_sales, 25); assert.equal(shop.total_listings, 10); assert.equal(shop.rating, 4.5);
    assert.doesNotMatch(JSON.stringify(rows), /raw_data|includeRaw|tracking=secret/);
});
test('official data-service payloads map to full detail rows', () => {
    const row = mapApiListing({ listing: { listing_id: 4301561699, state: 'active', title: 'Jacket', description: 'A coat',
        price: { amount: 2500, divisor: 100, currency_code: 'USD' }, quantity: 1, tags: ['vintage'], materials: ['canvas', 'cotton'], shop_id: 42, taxonomy_id: 7 },
        images: [{ url_570xN: 'small2', url_fullxfull: 'full2', rank: 2 }, { url_570xN: 'small1', url_fullxfull: 'full1', rank: 1 }],
        shopName: 'VintageShop', sellerId: '99', category: 'Jackets', rating: 4.5, reviewCount: 8 });
    assert.equal(row.item_id, '4301561699'); assert.equal(row.current_price, 25); assert.equal(row.currency, 'USD');
    assert.equal(row.main_image_url, 'full1'); assert.deepEqual(row.additional_image_urls, ['full2']);
    assert.equal(row.status, 'available'); assert.equal(row.seller_url, 'https://www.etsy.com/shop/VintageShop');
    assert.deepEqual(row.materials, ['canvas', 'cotton']); assert.equal(row.category, 'Jackets');
    assert.equal(row.detailsFetched, true);
    const gone = mapApiListing({ listing: { listing_id: 1, state: 'sold_out', title: 'Gone', description: '',
        price: { amount: 100, divisor: 100, currency_code: 'USD' }, quantity: 0, tags: [], materials: [], shop_id: 42, taxonomy_id: 0 },
        images: [], shopName: null, sellerId: null, category: null, rating: null, reviewCount: null });
    assert.equal(gone.status, 'unavailable'); assert.equal(gone.main_image_url, null); assert.equal(gone.detailsFetched, true);
});
test('app-key input is normalized, format-checked, and shipped in the schema', () => {
    assert.equal(normalizeInput({ searchKeywords: ['x'], etsyApiKey: '  ' }).etsyApiKey, undefined);
    assert.equal(normalizeInput({ searchKeywords: ['x'], etsyApiKey: ' key123:secret456 ' }).etsyApiKey, 'key123:secret456');
    validateInput(normalizeInput({ searchKeywords: ['x'], etsyApiKey: 'key123:secret456' }));
    for (const bad of ['no-colon', 'a:b:c', ':secret', 'key:']) assert.throws(() => validateInput(normalizeInput({ searchKeywords: ['x'], etsyApiKey: bad })), /etsyApiKey/);
    assert.ok(JSON.parse(readFileSync('.actor/input_schema.json', 'utf8')).properties.etsyApiKey);
});
test('schemas have every shipped input and normalized output field', () => {
    const actor = JSON.parse(readFileSync('.actor/actor.json', 'utf8')); assert.equal(actor.defaultMemoryMbytes, 512); assert.equal(actor.defaultRunOptions.timeoutSecs, 10000);
    const schema = JSON.parse(readFileSync('.actor/input_schema.json', 'utf8'));
    assert.equal(schema.properties.searchMaxResults.default, 10); assert.equal(schema.properties.enableListingSearch.default, true);
    const fields = JSON.parse(readFileSync('.actor/dataset_schema.json', 'utf8')).fields.properties;
    for (const key of Object.keys(partialListing('https://www.etsy.com/listing/123'))) assert.ok(key in fields, key);
});
test('buyer-facing copy and generated notifications pass secrecy audit', () => {
    const forbidden = /\b(?:endpoint|API|HTML parse|cheerio|undici|got-scraping|HTTP request|DOM|headers|cookies|selectors|anti-bot|pagination|GraphQL|XHR|proxy host)\b|__INITIAL_STATE__|includeRaw|raw_data/i;
    for (const path of ['README.md', 'src/utils/actorLog.ts', ...readdirSync('.actor').map((x) => `.actor/${x}`)]) {
        // Required Apify link-template identifiers are schema syntax, not prose.
        const content = readFileSync(path, 'utf8').replace(/\{\{links\.[^}]+\}\}/g, ''); assert.doesNotMatch(content, forbidden, path);
    }
    const row = { ...partialListing('https://www.etsy.com/listing/123'), title: 'Vintage find' };
    assert.doesNotMatch(JSON.stringify(webhookPayload(row, 'json')), forbidden); assert.doesNotMatch(JSON.stringify(webhookPayload(row, 'slack')), forbidden);
});
test('installed Apify SDK writes and charges once per result and stops within actual budget', () => {
    const directory = mkdtempSync(join(tmpdir(), 'etsy-sdk-'));
    try {
        const code = `import assert from 'node:assert/strict'; import { Actor, log } from 'apify'; import { pushDataAndCharge } from './dist/utils/ppeCharge.js'; import { SpendingLimitReachedError } from './dist/utils/spendingLimit.js';
        log.setLevel(log.LEVELS.OFF);
        await Actor.init();
        assert.equal(await pushDataAndCharge({item_id:'first'}), true);
        assert.equal(await pushDataAndCharge({item_id:'second'}), false);
        await assert.rejects(pushDataAndCharge({item_id:'third'}), SpendingLimitReachedError);
        const dataset = await Actor.openDataset(); const data = await dataset.getData(); assert.equal(data.items.length, 2);
        assert.equal(Actor.getChargingManager().getChargedEventCount('result'), 2);
        assert.equal(Actor.getChargingManager().getChargedEventCount('apify-default-dataset-item'), 0);
        console.log('2 writes, 2 charges, clean budget stop'); await Actor.exit();`;
        const result = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', timeout: 30000, env: { ...process.env,
            CRAWLEE_STORAGE_DIR: directory, ACTOR_TEST_PAY_PER_EVENT: 'true', ACTOR_MAX_TOTAL_CHARGE_USD: '2',
            APIFY_ACTOR_PRICING_INFO: JSON.stringify({ pricingModel: 'PAY_PER_EVENT', pricingPerEvent: { actorChargeEvents: { result: { eventPriceUsd: 1, eventTitle: 'Result' } } } }),
            APIFY_CHARGED_ACTOR_EVENT_COUNTS: '{}' } });
        assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`); assert.match(result.stdout, /2 writes, 2 charges/);
    } finally { rmSync(directory, { recursive: true, force: true }); }
});
