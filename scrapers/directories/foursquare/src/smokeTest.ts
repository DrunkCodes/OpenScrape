/**
 * End-to-end local checks for the run orchestration: streaming, enrichment,
 * dedupe, free-tier gating, spending-limit stop, webhooks, validation and error
 * hygiene. No network calls — the data source is stubbed so every branch is
 * deterministic.
 *
 * Run: npm run smoke
 */

import { createServer, type Server } from 'node:http';
import { runActor } from './runner.js';
import type { ActorInput, PlaceRecord, RunLogger } from './types.js';
import {
    FoursquareClient,
    resolveAccessKey,
    type FoursquareDataSource,
    type SearchOptions,
} from './utils/foursquareClient.js';
import type { RawPlace } from './utils/mapping.js';
import { safeErrorMessage } from './utils/safeLog.js';

const KEY_SENTINEL = 'fsq3SEKRETKEYVALUE1234567890';
const PROXY_SENTINEL = 'gw.dataimpulse.com';
const PROXY_CREDENTIAL_SENTINEL = 'supersecretproxycredential';

interface CheckResult {
    name: string;
    ok: boolean;
    detail?: string;
}

const checks: CheckResult[] = [];

function check(name: string, ok: boolean, detail?: string): void {
    checks.push({ name, ok, detail });
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail && !ok ? ` — ${detail}` : ''}`);
}

function captureLogger(): { log: RunLogger; lines: string[] } {
    const lines: string[] = [];
    return {
        lines,
        log: {
            info: (m) => lines.push(`INFO ${m}`),
            warning: (m) => lines.push(`WARN ${m}`),
            error: (m) => lines.push(`ERROR ${m}`),
        },
    };
}

function place(id: string, name: string, overrides: Partial<RawPlace> = {}): RawPlace {
    return {
        fsq_id: id.padEnd(24, '0').slice(0, 24),
        name,
        tel: '+1 512-555-0101',
        website: `https://${name.toLowerCase().replace(/[^a-z]/g, '')}.example.com`,
        email: `hello@${name.toLowerCase().replace(/[^a-z]/g, '')}.example.com`,
        social_media: { instagram: name.toLowerCase().replace(/[^a-z]/g, '') },
        location: {
            address: '100 Main St',
            formatted_address: '100 Main St, Austin, TX 78701',
            locality: 'Austin',
            region: 'TX',
            postcode: '78701',
            country: 'United States',
        },
        geocodes: { main: { latitude: 30.2672, longitude: -97.7431 } },
        categories: [{ id: 13032, name: 'Coffee Shop' }],
        link: `https://foursquare.com/v/place/${id.padEnd(24, '0').slice(0, 24)}`,
        distance: 250,
        ...overrides,
    };
}

function premiumPlace(id: string, name: string): RawPlace {
    return {
        ...place(id, name),
        hours: {
            regular: [
                { day: 1, open: '0700', close: '1700' },
                { day: 2, open: '0700', close: '1700' },
            ],
        },
        rating: 8.7,
        stats: { total_ratings: 214 },
        price: 2,
        photos: [{ prefix: 'https://fastly.4sqi.net/img/general/', suffix: '.jpg' }],
    };
}

interface StubOptions {
    count?: number;
    premium?: boolean;
    searchError?: Error;
    websiteHtml?: string | null;
    tips?: number;
    duplicateIds?: boolean;
}

function makeStub(opts: StubOptions = {}): FoursquareDataSource & { detailCalls: number; searchCalls: number } {
    const count = opts.count ?? 10;
    const premium = opts.premium !== false;
    const stub = {
        detailCalls: 0,
        searchCalls: 0,
        hasAccessKey: () => true,
        premiumFieldsStatus: () => (premium ? true : false),
        async warmUp(): Promise<void> {
            /* no-op */
        },
        async searchPlaces(_opts: SearchOptions): Promise<RawPlace[]> {
            stub.searchCalls += 1;
            if (opts.searchError) throw opts.searchError;
            const results: RawPlace[] = [];
            for (let i = 0; i < count; i += 1) {
                const id = opts.duplicateIds ? 'aaaa' : idFor(i);
                const name = `Stub Place ${opts.duplicateIds ? 1 : i + 1}`;
                results.push(premium ? premiumPlace(id, name) : place(id, name));
            }
            // Simulate a page of results with premium fields omitted when the
            // access level does not include them.
            if (!premium) {
                return results.map((r) => ({ ...r, hours: undefined, rating: undefined, stats: undefined, price: undefined, photos: undefined }));
            }
            return results;
        },
        async fetchPlaceDetails(fsqId: string): Promise<RawPlace | null> {
            stub.detailCalls += 1;
            const name = 'Stub Place 1';
            return premium ? premiumPlace(fsqId, name) : place(fsqId, name);
        },
        async fetchTips(): Promise<Array<{ text: string; created_at: string; likes: { count: number } }>> {
            const total = opts.tips ?? 3;
            return Array.from({ length: total }, (_, i) => ({
                text: `Great coffee, visit ${i + 1}`,
                created_at: '2028-04-01T12:00:00.000Z',
                likes: { count: i },
            }));
        },
        async fetchWebsiteHtml(): Promise<string | null> {
            return opts.websiteHtml ?? null;
        },
    };
    return stub as unknown as FoursquareDataSource & { detailCalls: number; searchCalls: number };
}

function idFor(index: number): string {
    return `${String(index + 1).padStart(4, '0')}bcd${'0123456789abcdef'.slice(0, 2)}`;
}

function withEnv<T>(env: Record<string, string | undefined>, fn: () => Promise<T>): Promise<T> {
    const saved: Record<string, string | undefined> = {};
    for (const key of Object.keys(env)) saved[key] = process.env[key];
    for (const [key, value] of Object.entries(env)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
    }
    return fn().finally(() => {
        for (const [key, value] of Object.entries(saved)) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
    }) as Promise<T>;
}

const DEMO_INPUT: ActorInput = {
    enableSearch: true,
    searchTasks: [{ query: 'coffee shops', location: 'Austin, TX', placesPerQuery: 10 }],
    placesPerQuery: 10,
    fetchPlaceDetails: true,
    maxItems: 10,
};

async function scenarioLocalDemo(): Promise<void> {
    const { log } = captureLogger();
    const pushed: PlaceRecord[] = [];
    const summary = await runActor(DEMO_INPUT, makeStub(), async (record) => {
        pushed.push(record);
        return true;
    }, log);

    check('local demo: 10 places streamed', pushed.length === 10, `got ${pushed.length}`);
    check('local demo: no paywall gating locally', summary.paywall.detected === false);
    check('local demo: full profiles added in place', pushed.every((r) => r.detailsFetched));
    check('local demo: one row per place (no duplicates)', summary.duplicateCount === 0);
    check('local demo: contact tags populated', pushed.every((r) => r.hasPhone && r.hasWebsite && r.hasEmail));
    check('local demo: hours and rating present', pushed.every((r) => r.hasHours && r.rating === 8.7));
    check('local demo: featureType tagged as search', pushed.every((r) => r.featureType === 'search'));
}

async function scenarioPaying(): Promise<void> {
    const { log, lines } = captureLogger();
    const pushed: PlaceRecord[] = [];
    await withEnv({ APIFY_USER_IS_PAYING: 'true', APIFY_USER_PRICING_TIER: 'GOLD' }, async () => {
        await runActor(DEMO_INPUT, makeStub(), async (record) => {
            pushed.push(record);
            return true;
        }, log);
    });

    check('paying user: full requested rows', pushed.length === 10, `got ${pushed.length}`);
    check('paying user: logged full-output notice', lines.some((l) => l.includes('Paying user — full output.')));
}

async function scenarioFreeLimit(): Promise<void> {
    const { log, lines } = captureLogger();
    const pushed: PlaceRecord[] = [];
    const summary = await withEnv(
        { APIFY_USER_IS_PAYING: 'false', APIFY_USER_PRICING_TIER: 'FREE', FREE_TIER_MODE: 'limit', FREE_TIER_MAX_ITEMS: '2' },
        async () =>
            runActor(DEMO_INPUT, makeStub(), async (record) => {
                pushed.push(record);
                return true;
            }, log),
    );

    check('free tier (limit): capped at 2 rows', pushed.length === 2, `got ${pushed.length}`);
    check('free tier (limit): paywall reported', summary.paywall.limited === true && summary.paywall.isPaying === false);
    check('free tier (limit): freeTierMaxItems reported', summary.paywall.freeTierMaxItems === 2);
    check('free tier (limit): upgrade warning logged', lines.some((l) => l.startsWith('WARN') && l.includes('Free plan detected')));
    check('free tier (limit): no thrown error', true);
}

async function scenarioFreeBlock(): Promise<void> {
    const { log, lines } = captureLogger();
    const pushed: PlaceRecord[] = [];
    const summary = await withEnv(
        { APIFY_USER_IS_PAYING: 'false', APIFY_USER_PRICING_TIER: 'FREE', FREE_TIER_MODE: 'block' },
        async () =>
            runActor(DEMO_INPUT, makeStub(), async (record) => {
                pushed.push(record);
                return true;
            }, log),
    );

    check('free tier (block): zero rows', pushed.length === 0, `got ${pushed.length}`);
    check('free tier (block): blocked flag reported', summary.paywall.blocked === true);
    check(
        'free tier (block): upgrade message logged',
        lines.some((l) => l.includes('Upgrade your plan to access live Foursquare place data')),
    );
}

async function scenarioValidation(): Promise<void> {
    const { log } = captureLogger();
    const cases: Array<{ name: string; input: ActorInput; expect: string }> = [
        {
            name: 'validation: empty keyword',
            input: { enableSearch: true, searchTasks: [{ query: '', location: 'Austin, TX' }] },
            expect: 'missing a keyword',
        },
        {
            name: 'validation: empty location without coordinates',
            input: { enableSearch: true, searchTasks: [{ query: 'coffee shops', location: '' }] },
            expect: 'missing a location',
        },
        {
            name: 'validation: search toggled off and nothing else enabled',
            input: { enableSearch: false, enableNearby: false, enableScrapeByUrl: false },
            expect: 'Nothing to collect',
        },
        {
            name: 'validation: nearby on without location',
            input: { enableSearch: false, enableNearby: true, nearbyLocation: '' },
            expect: 'Nearby discovery is enabled but no location',
        },
        {
            name: 'validation: scrape by URL with an unusable link',
            input: { enableSearch: false, enableScrapeByUrl: true, scrapeUrls: ['https://example.com/not-a-place'] },
            expect: 'usable Foursquare place link',
        },
        {
            name: 'validation: bad webhook URL',
            input: { ...DEMO_INPUT, webhookUrl: 'not-a-url' },
            expect: 'webhookUrl must be a valid http or https URL',
        },
    ];

    for (const testCase of cases) {
        let message = '';
        try {
            await runActor(testCase.input, makeStub({ count: 1 }), async () => true, log);
        } catch (error) {
            message = safeErrorMessage(error);
        }
        check(testCase.name, message.includes(testCase.expect), `got "${message}"`);
    }
}

async function scenarioPremiumUnavailable(): Promise<void> {
    const { log, lines } = captureLogger();
    const pushed: PlaceRecord[] = [];
    const summary = await runActor(DEMO_INPUT, makeStub({ premium: false }), async (record) => {
        pushed.push(record);
        return true;
    }, log);

    check('premium unavailable: every place still exported', pushed.length === 10, `got ${pushed.length}`);
    check('premium unavailable: reported in summary', summary.premiumFieldsAvailable === false);
    check(
        'premium unavailable: explained once in the log',
        lines.some((l) => l.startsWith('WARN') && l.includes('premium developer data')),
    );
    check('premium unavailable: rows keep their contact fields', pushed.every((r) => r.hasPhone && r.hasWebsite));
}

async function scenarioSpendingLimit(): Promise<void> {
    const { log } = captureLogger();
    const pushed: PlaceRecord[] = [];
    const summary = await runActor(DEMO_INPUT, makeStub(), async (record) => {
        pushed.push(record);
        return pushed.length < 3;
    }, log);

    check('spending limit: stopped at the budget boundary', pushed.length === 3, `got ${pushed.length}`);
    check('spending limit: reported in summary', summary.spendingLimitReached === true);
}

async function scenarioDedupe(): Promise<void> {
    const { log } = captureLogger();
    const pushed: PlaceRecord[] = [];
    const summary = await runActor(
        {
            enableSearch: true,
            searchTasks: [
                { query: 'coffee shops', location: 'Austin, TX', placesPerQuery: 5 },
                { query: 'coffee', location: 'Austin, TX', placesPerQuery: 5 },
            ],
            fetchPlaceDetails: false,
            maxItems: 50,
        },
        makeStub({ count: 3, duplicateIds: true }),
        async (record) => {
            pushed.push(record);
            return true;
        },
        log,
    );

    check('dedupe: repeated place IDs written once', pushed.length === 1, `got ${pushed.length}`);
    check('dedupe: duplicates counted', summary.duplicateCount >= 1);
}

async function scenarioReviewsAndLeadDetails(): Promise<void> {
    const { log } = captureLogger();
    const pushed: PlaceRecord[] = [];
    await runActor(
        { ...DEMO_INPUT, enableReviews: true, reviewsMaxPerPlace: 5, enableLeadDetails: true, maxItems: 2 },
        makeStub({
            count: 2,
            websiteHtml:
                '<html><body><a href="mailto:owner@stubplace.com">Email</a><a href="tel:+15125550199">Call</a><a href="https://www.facebook.com/stubplace">FB</a></body></html>',
        }),
        async (record) => {
            pushed.push(record);
            return true;
        },
        log,
    );

    check('reviews: added to the same rows', pushed.length === 2 && pushed.every((r) => (r.reviews?.length ?? 0) > 0));
    check('reviews: capped per place', pushed.every((r) => (r.reviews?.length ?? 0) <= 5));
    check(
        'lead details: website contact added in place',
        pushed.some((r) => (r.emails ?? []).includes('owner@stubplace.com')),
    );
    check('lead details: social profile added', pushed.some((r) => (r.socials ?? []).some((s) => s.includes('facebook.com'))));
}

async function scenarioScrapeByUrl(): Promise<void> {
    const { log, lines } = captureLogger();
    const pushed: PlaceRecord[] = [];
    const summary = await runActor(
        {
            enableSearch: false,
            enableScrapeByUrl: true,
            scrapeUrls: ['https://foursquare.com/v/central-park/40f9cfd0f964a5202d6c1fe3', 'https://example.com/nope'],
            enableReviews: true,
        },
        makeStub({ count: 1, tips: 2 }),
        async (record) => {
            pushed.push(record);
            return true;
        },
        log,
    );

    check('by URL: link resolved into a row', pushed.length === 1, `got ${pushed.length}`);
    check('by URL: tagged as scrape_by_url', pushed[0]?.featureType === 'scrape_by_url');
    check('by URL: flagged as a full profile', pushed[0]?.detailsFetched === true);
    check('by URL: unusable link skipped and reported', summary.scrapeUrls === 1 && lines.some((l) => l.includes('Skipped 1 entry')));
}

async function scenarioErrorHygiene(): Promise<void> {
    const { log } = captureLogger();
    const summary = await runActor(
        DEMO_INPUT,
        makeStub({
            searchError: new Error(
                `connect ECONNREFUSED http://user:${PROXY_CREDENTIAL_SENTINEL}@${PROXY_SENTINEL}:10000 failed for key ${KEY_SENTINEL}`,
            ),
        }),
        async () => true,
        log,
    );

    const joined = summary.errors.join(' | ');
    check('error hygiene: summary carries a sanitized sentence', summary.errors.length > 0 && !joined.includes('ECONNREFUSED'));
    check('error hygiene: no host leaked', !joined.includes(PROXY_SENTINEL));
    check('error hygiene: no credentials leaked', !joined.includes(PROXY_CREDENTIAL_SENTINEL));
    check('error hygiene: no key material leaked', !joined.includes(KEY_SENTINEL));
    check('error hygiene: no raw address syntax leaked', !/https?:\/\//.test(joined), joined);
}

async function scenarioKeyNeverLeaks(): Promise<void> {
    const { log, lines } = captureLogger();
    const pushed: PlaceRecord[] = [];
    await withEnv({ FOURSQUARE_API_KEY: KEY_SENTINEL }, async () => {
        check('access key: resolved from the owner environment', resolveAccessKey() === KEY_SENTINEL);
        await runActor(DEMO_INPUT, makeStub(), async (record) => {
            pushed.push(record);
            return true;
        }, log);
    });

    const serialized = JSON.stringify(pushed);
    check('access key: absent from every dataset row', !serialized.includes(KEY_SENTINEL));
    check('access key: absent from all log lines', !lines.join('\n').includes(KEY_SENTINEL));
}

async function scenarioMissingKey(): Promise<void> {
    await withEnv({ FOURSQUARE_API_KEY: undefined, FSQ_API_KEY: undefined }, async () => {
        check('access key: none configured resolves to null', resolveAccessKey() === null);
        const client = new FoursquareClient({ apiKey: null });
        let message = '';
        try {
            await client.warmUp();
        } catch (error) {
            message = safeErrorMessage(error);
        }
        check(
            'access key: missing key produces a clear, curated message',
            message.includes('No Foursquare developer access key is configured'),
            `got "${message}"`,
        );
    });
}

async function scenarioWebhook(): Promise<void> {
    const received: Array<Record<string, unknown>> = [];
    const server: Server = createServer((req, res) => {
        let body = '';
        req.on('data', (chunk) => {
            body += chunk;
        });
        req.on('end', () => {
            try {
                received.push(JSON.parse(body) as Record<string, unknown>);
            } catch {
                received.push({ parseError: true });
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end('{}');
        });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;

    try {
        const { log } = captureLogger();
        await withEnv({ FOURSQUARE_API_KEY: KEY_SENTINEL }, async () => {
            await runActor(
                { ...DEMO_INPUT, maxItems: 2, webhookUrl: `http://127.0.0.1:${port}/hook`, webhookFormat: 'json' },
                makeStub({ count: 2 }),
                async () => true,
                log,
            );
            await runActor(
                { ...DEMO_INPUT, maxItems: 1, webhookUrl: `http://127.0.0.1:${port}/hook`, webhookFormat: 'slack' },
                makeStub({ count: 1 }),
                async () => true,
                log,
            );
        });

        // Webhook delivery is fire-and-forget — give the final pushes a moment.
        await new Promise((resolve) => setTimeout(resolve, 750));

        check('webhook: JSON records delivered', received.length === 3, `got ${received.length}`);
        check('webhook: payload carries the place name', received[0]?.name === 'Stub Place 1');
        check('webhook: Slack payload shaped for Slack', typeof received[2]?.text === 'string');
        check('webhook: no key material in payloads', !JSON.stringify(received).includes(KEY_SENTINEL));
        check('webhook: no raw source payloads attached', !JSON.stringify(received).includes('social_media'));
    } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
    }
}

async function main(): Promise<void> {
    await scenarioLocalDemo();
    await scenarioPaying();
    await scenarioFreeLimit();
    await scenarioFreeBlock();
    await scenarioValidation();
    await scenarioPremiumUnavailable();
    await scenarioSpendingLimit();
    await scenarioDedupe();
    await scenarioReviewsAndLeadDetails();
    await scenarioScrapeByUrl();
    await scenarioErrorHygiene();
    await scenarioKeyNeverLeaks();
    await scenarioMissingKey();
    await scenarioWebhook();

    const failed = checks.filter((c) => !c.ok);
    console.log(`\n${checks.length - failed.length}/${checks.length} checks passed`);
    if (failed.length) {
        console.error(`FAILED: ${failed.map((f) => f.name).join(', ')}`);
        process.exitCode = 1;
    }
}

main().catch((error) => {
    console.error(`smokeTest failed: ${safeErrorMessage(error)}`);
    process.exitCode = 1;
});
