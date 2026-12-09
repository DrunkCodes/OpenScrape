/**
 * Stub smoke test — offline validation of paywall scenarios, the runner
 * contract, and error hygiene. No network access is performed.
 * Run: npm run test:stub
 */

import { createServer } from 'node:http';
import { applyFreeTier, getPaywall } from './utils/paywall.js';
import { FindLawClient } from './utils/findlawClient.js';
import { isSpendingLimitReached, SpendingLimitReachedError } from './utils/spendingLimit.js';
import { runActor, getEnabledFeatures } from './runner.js';
import type { DatasetRecord, RunLogger } from './types.js';
import { normalizeInput } from './normalizeInput.js';
import { extractEmailsFromHtml, extractPhonesFromHtml, extractSocialLinks } from './utils/emailHunt.js';
import { isRealListing, parseSerpCards, runSearchLawyersFeature } from './features/searchLawyers.js';
import { RunState } from './utils/runState.js';
import * as cheerio from 'cheerio';
import { cleanAwardList, isDirectoryOwned } from './utils/domains.js';
import { withDepth } from './utils/stateCities.js';
import { resolveCombinationLimit } from './utils/combinationLimits.js';

let failures = 0;

function check(name: string, condition: boolean, detail?: string): void {
    if (condition) {
        console.log(`  ok    ${name}`);
    } else {
        failures += 1;
        console.error(`  FAIL  ${name}${detail ? ` — ${detail}` : ''}`);
    }
}

function withEnv<T>(vars: Record<string, string | undefined>, fn: () => T): T {
    const saved: Record<string, string | undefined> = {};
    for (const [k, v] of Object.entries(vars)) {
        saved[k] = process.env[k];
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
    }
    try {
        return fn();
    } finally {
        for (const [k, v] of Object.entries(saved)) {
            if (v === undefined) delete process.env[k];
            else process.env[k] = v;
        }
    }
}

const noopLog: RunLogger = {
    info: () => {},
    warning: () => {},
    error: () => {},
};

// ---------------------------------------------------------------------------
// 1) Paywall detection
// ---------------------------------------------------------------------------
console.log('\n[1] Paywall detection');

check(
    'local dev (no env vars) → detected=false',
    withEnv({ APIFY_USER_IS_PAYING: undefined, APIFY_USER_PRICING_TIER: undefined }, () => !getPaywall().detected),
);

check(
    'free user (IS_PAYING=false, tier=FREE) → detected, not paying',
    withEnv({ APIFY_USER_IS_PAYING: 'false', APIFY_USER_PRICING_TIER: 'FREE' }, () => {
        const pw = getPaywall();
        return pw.detected && !pw.isPaying && pw.pricingTier === 'FREE';
    }),
);

check(
    'paying user (IS_PAYING=true) → paying',
    withEnv({ APIFY_USER_IS_PAYING: 'true' }, () => getPaywall().isPaying),
);

check(
    'tier fallback (tier=GOLD, flag absent) → paying',
    withEnv({ APIFY_USER_IS_PAYING: undefined, APIFY_USER_PRICING_TIER: 'GOLD' }, () => getPaywall().isPaying),
);

check(
    'true-ish values (1, yes, TRUE) → paying',
    withEnv({ APIFY_USER_IS_PAYING: undefined, APIFY_USER_PRICING_TIER: undefined }, () => {
        process.env.APIFY_USER_IS_PAYING = '1';
        const a = getPaywall().isPaying;
        process.env.APIFY_USER_IS_PAYING = 'YES';
        const b = getPaywall().isPaying;
        process.env.APIFY_USER_IS_PAYING = 'True';
        const c = getPaywall().isPaying;
        return a && b && c;
    }),
);

// ---------------------------------------------------------------------------
// 2) Paywall application
// ---------------------------------------------------------------------------
console.log('\n[2] Paywall application');

withEnv({ APIFY_USER_IS_PAYING: 'false', APIFY_USER_PRICING_TIER: 'FREE', FREE_TIER_MODE: undefined, FREE_TIER_MAX_ITEMS: undefined }, () => {
    const applied = applyFreeTier(10_000);
    check('free + limit mode → capped to 2', applied.effectiveMaxItems === 2 && applied.limited && !applied.blocked);
});

withEnv({ APIFY_USER_IS_PAYING: 'false', FREE_TIER_MAX_ITEMS: '7' }, () => {
    const applied = applyFreeTier(10_000);
    check('FREE_TIER_MAX_ITEMS env respected', applied.effectiveMaxItems === 7);
});

withEnv({ APIFY_USER_IS_PAYING: 'false', FREE_TIER_MODE: 'block' }, () => {
    const applied = applyFreeTier(10_000);
    check('block mode → blocked, zero items', applied.blocked && applied.effectiveMaxItems === 0);
});

withEnv({ APIFY_USER_IS_PAYING: 'true' }, () => {
    const applied = applyFreeTier(10_000);
    check('paying user → uncapped', applied.effectiveMaxItems === 10_000 && !applied.limited && !applied.blocked);
});

withEnv({ APIFY_USER_IS_PAYING: undefined, APIFY_USER_PRICING_TIER: undefined }, () => {
    const applied = applyFreeTier(10_000);
    check('local dev → uncapped', applied.effectiveMaxItems === 10_000 && !applied.limited && !applied.blocked);
});

// ---------------------------------------------------------------------------
// 3) Spending-limit helper
// ---------------------------------------------------------------------------
console.log('\n[3] Spending limit');

check('eventChargeLimitReached=true → reached', isSpendingLimitReached({ eventChargeLimitReached: true }));
check('all chargeableWithinLimit zero → reached', isSpendingLimitReached({ chargeableWithinLimit: { result: 0 } }));
check('room remaining → not reached', !isSpendingLimitReached({ chargeableWithinLimit: { result: 5 } }));
check('void result → not reached', !isSpendingLimitReached(undefined));
check('error class name', new SpendingLimitReachedError().name === 'SpendingLimitReachedError');

// ---------------------------------------------------------------------------
// 4) Input normalization & validation errors
// ---------------------------------------------------------------------------
console.log('\n[4] Input normalization');

check(
    'defaults: lead details ON, maxItems 10000',
    (() => {
        const n = normalizeInput({ enableSearchLawyers: true, searchStates: ['New York'] });
        return n.enableLeadDetails === true && n.maxItems === 10_000 && n.webhookFormat === 'json';
    })(),
);

check(
    'invalid webhook URL kept by normalize (runner rejects it later)',
    normalizeInput({ enableScrapeByUrl: true, scrapeUrls: ['x'], webhookUrl: 'not-a-url' }).webhookUrl ===
        'not-a-url',
);

// ---------------------------------------------------------------------------
// 5) Runner contract against a stub client (no network)
// ---------------------------------------------------------------------------
console.log('\n[5] Runner contract (stub client)');

class StubClient {
    totalRequests = 0;
}

const stubInput: import('./types.js').ActorInput = {
    enableSearchLawyers: true,
    searchPracticeAreas: ['personal injury'],
    searchStates: ['New York'],
    maxItems: 5,
};

check(
    'features enabled as expected',
    (() => {
        const n = normalizeInput(stubInput);
        const f = getEnabledFeatures(n);
        return f.length === 1 && f[0] === 'lawyer_search';
    })(),
);

// Free simulation through the real runner with a zero-page SERP (stub fetch
// returns empty; the point is gating + graceful summary, not data).
(async () => {
    console.log('\n[6] Runner free-tier integration (no network)');

    // Free user with block mode → summary says blocked, zero work.
    withEnv({ APIFY_USER_IS_PAYING: 'false', APIFY_USER_PRICING_TIER: 'FREE', FREE_TIER_MODE: 'block' }, () => {});
    process.env.APIFY_USER_IS_PAYING = 'false';
    process.env.APIFY_USER_PRICING_TIER = 'FREE';
    process.env.FREE_TIER_MODE = 'block';

    {
        const client = new StubClient() as unknown as import('./utils/findlawClient.js').FindLawClient;
        const pushed: DatasetRecord[] = [];
        const summary = await runActor(
            stubInput,
            client,
            async (record) => {
                pushed.push(record);
                return true;
            },
            noopLog,
        );
        check(
            'free + block mode → zero rows, paywall object present',
            summary.totalPushed === 0 && summary.paywall.blocked === true && summary.paywall.detected && !summary.paywall.isPaying,
        );
    }

    // Free user in limit mode → maxItems clamped to 2 in the run state.
    process.env.FREE_TIER_MODE = 'limit';
    {
        const client = new StubClient() as unknown as import('./utils/findlawClient.js').FindLawClient;
        const summary = await runActor(stubInput, client, async () => true, noopLog);
        check(
            'free + limit mode → paywall limited, capped cap in effect',
            summary.paywall.limited === true && summary.paywall.detected && !summary.paywall.isPaying,
        );
    }

    // Paying user → paywall reports paying, not limited.
    process.env.APIFY_USER_IS_PAYING = 'true';
    {
        const client = new StubClient() as unknown as import('./utils/findlawClient.js').FindLawClient;
        const summary = await runActor(stubInput, client, async () => true, noopLog);
        check(
            'paying → paywall isPaying, not limited',
            summary.paywall.isPaying && !summary.paywall.limited && !summary.paywall.blocked,
        );
    }

    // Local dev → not gated.
    delete process.env.APIFY_USER_IS_PAYING;
    delete process.env.APIFY_USER_PRICING_TIER;
    delete process.env.FREE_TIER_MODE;
    {
        const client = new StubClient() as unknown as import('./utils/findlawClient.js').FindLawClient;
        const summary = await runActor(stubInput, client, async () => true, noopLog);
        check('local dev → paywall not detected, uncapped', !summary.paywall.detected && !summary.paywall.limited);
    }

    // ---------------------------------------------------------------------------
    // 7) Error hygiene — parsers & client errors never carry URLs
    // ---------------------------------------------------------------------------
    console.log('\n[7] Error hygiene');

    const sample = [
        '<html><body>',
        '<a href="mailto:info@acmelaw.com">info@acmelaw.com</a>',
        '<a href="tel:+12125550123">(212) 555-0123</a>',
        '<a href="https://facebook.com/acmelaw">Facebook</a>',
        '<a href="https://linkedin.com/in/janedoe">LinkedIn</a>',
        '</body></html>',
    ].join('\n');

    check('email extraction works', extractEmailsFromHtml(sample).includes('info@acmelaw.com'));
    check('phone extraction works', extractPhonesFromHtml(sample).some((p) => p.includes('212')));
    check('social extraction works', extractSocialLinks(sample).length === 2);
    check('junk names filtered', !isRealListing({ name: 'Support', url: 'https://findlaw.com/x/1' } as never));

    // ---------------------------------------------------------------------------
    // 8) Collection efficiency — no repeated work per row
    // ---------------------------------------------------------------------------
    console.log('\n[8] Collection efficiency');

    let workUnits = 0;
    let inFlightNow = 0;
    let peakInFlight = 0;
    const refusedOnce = new Set<string>();
    const pageBody = `<html><body>FindLaw directory ${'x'.repeat(500)}</body></html>`;
    const localServer = createServer((req, res) => {
        const path = (req.url ?? '/').split('?')[0];
        workUnits += 1;
        inFlightNow += 1;
        peakInFlight = Math.max(peakInFlight, inFlightNow);
        res.on('close', () => {
            inFlightNow -= 1;
        });
        if (path === '/always-refused' || (path === '/refused-once' && !refusedOnce.has(path))) {
            refusedOnce.add(path);
            res.writeHead(403, { 'Content-Type': 'text/html' });
            res.end('<html>not available</html>');
            return;
        }
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end(pageBody);
    });
    await new Promise<void>((resolve) => localServer.listen(0, '127.0.0.1', () => resolve()));
    const localPort = (localServer.address() as import('node:net').AddressInfo).port;
    const localBase = `http://127.0.0.1:${localPort}`;

    const visitSessions: string[] = [];
    let freshExitsUsed = 0;
    const offline = new FindLawClient({
        baseUrl: localBase,
        poolSize: 1,
        delayBetweenRequestsMs: 1,
        getProxyUrl: () => {
            freshExitsUsed += 1;
            return undefined;
        },
        getProxyUrlForSession: (sessionId) => {
            visitSessions.push(sessionId);
            return undefined;
        },
    });

    // A session is established once per worker — never before every single read.
    workUnits = 0;
    for (let i = 0; i < 3; i += 1) await offline.fetchHtml('/listing/1');
    check('session established once per worker, not per read', workUnits === 4, `work units: ${workUnits} (expected 4)`);

    workUnits = 0;
    await offline.fetchHtml('/listing/1');
    check('later reads reuse the established session', workUnits === 1, `work units: ${workUnits} (expected 1)`);

    // A site visit keeps one session for every page it reads.
    visitSessions.length = 0;
    const freshBefore = freshExitsUsed;
    const visit = offline.openSiteVisit();
    for (const suffix of ['/', '/contact', '/about']) await visit(`${localBase}${suffix}`);
    check(
        'a site visit reuses one session for all of its pages',
        visitSessions.length === 3 && new Set(visitSessions).size === 1,
        `sessions: ${visitSessions.length}, distinct: ${new Set(visitSessions).size}`,
    );
    check('a site visit does not churn extra sessions', freshExitsUsed === freshBefore);

    const secondVisit = offline.openSiteVisit();
    await secondVisit(`${localBase}/contact`);
    check('a separate visit gets its own session', new Set(visitSessions).size === 2);

    // An exit is held by its worker, not minted per request: a fresh residential
    // exit costs seconds of handshake, which is what made a run crawl.
    const workerExits: string[] = [];
    const reuseClient = new FindLawClient({
        baseUrl: localBase,
        poolSize: 1,
        delayBetweenRequestsMs: 1,
        getProxyUrlForSession: (sessionId) => {
            workerExits.push(sessionId);
            return undefined;
        },
    });
    for (let i = 0; i < 4; i += 1) await reuseClient.fetchHtml('/listing/1');
    check(
        'a worker holds one exit across many reads',
        workerExits.length >= 4 && new Set(workerExits).size === 1,
        `resolutions: ${workerExits.length}, distinct exits: ${new Set(workerExits).size}`,
    );

    // A refused exit is retired and replaced — never reused for the retry.
    const retiredExits: string[] = [];
    const retireClient = new FindLawClient({
        baseUrl: localBase,
        poolSize: 1,
        maxRetries: 3,
        delayBetweenRequestsMs: 1,
        getProxyUrlForSession: (sessionId) => {
            retiredExits.push(sessionId);
            return undefined;
        },
    });
    const refusedBody = await retireClient.fetchHtml('/refused-once');
    check(
        'a refused exit is retired and the retry uses a different one',
        refusedBody.includes('FindLaw') && new Set(retiredExits).size === 2,
        `distinct exits: ${new Set(retiredExits).size}`,
    );

    // One page can never hold a worker for minutes: the read has a budget, so a
    // bad exit costs the retry budget rather than the whole run's time.
    workUnits = 0;
    const boundedClient = new FindLawClient({
        baseUrl: localBase,
        poolSize: 1,
        maxRetries: 10,
        readBudgetMs: 600,
        delayBetweenRequestsMs: 1,
    });
    const budgetStarted = Date.now();
    let budgetThrew = false;
    try {
        await boundedClient.fetchHtml('/always-refused');
    } catch {
        budgetThrew = true;
    }
    const budgetMs = Date.now() - budgetStarted;
    check(
        'a read is bounded by its budget, not by its retry count',
        budgetThrew && workUnits < 10 && budgetMs < 4000,
        `requests: ${workUnits}, ${budgetMs}ms`,
    );

    // Parallel work is capped to what the exits can carry: giving a proxy more
    // concurrent work than it can serve makes every read time out instead.
    peakInFlight = 0;
    const cappedClient = new FindLawClient({
        baseUrl: localBase,
        poolSize: 4,
        maxInFlight: 3,
        delayBetweenRequestsMs: 1,
    });
    await Promise.all(Array.from({ length: 12 }, (_, i) => cappedClient.fetchHtml(`/listing/${i}`)));
    check(
        'requests in flight never exceed the cap',
        peakInFlight > 0 && peakInFlight <= 3,
        `peak in flight: ${peakInFlight}`,
    );

    localServer.close();

    // ---------------------------------------------------------------------------
    // 9) Search tasks — one row per task, each with its own cap
    // ---------------------------------------------------------------------------
    console.log('\n[9] Search tasks');

    check(
        'task rows become tasks with the cap from the row',
        (() => {
            const n = normalizeInput({
                enableSearchLawyers: true,
                searchTasks: [
                    { practiceArea: 'personal injury', state: 'Florida', city: 'Miami', maxResults: 500 },
                    { practiceArea: 'divorce', state: 'Florida', city: 'Tampa' },
                ],
            });
            return (
                n.searchTasks.length === 2 &&
                n.searchTasks[0].maxResults === 500 &&
                n.searchTasks[1].maxResults === 10 &&
                n.searchTasks[0].city === 'Miami'
            );
        })(),
    );

    check(
        'a task with no practice area is kept (state-wide)',
        normalizeInput({ enableSearchLawyers: true, searchTasks: [{ state: 'Texas' }] }).searchTasks
            .length === 1,
    );

    check(
        'task rows without a state are dropped, duplicates collapsed',
        (() => {
            const n = normalizeInput({
                enableSearchLawyers: true,
                searchTasks: [
                    { practiceArea: 'divorce' },
                    { practiceArea: 'divorce', state: 'Ohio' },
                    { practiceArea: 'Divorce', state: 'ohio' },
                ],
            });
            return n.searchTasks.length === 1 && n.searchTasks[0].state === 'Ohio';
        })(),
    );

    check(
        'the section default caps tasks that omit one',
        (() => {
            const n = normalizeInput({
                enableSearchLawyers: true,
                searchMaxResultsPerTask: 40,
                searchTasks: [{ state: 'Nevada', city: 'Reno' }],
            });
            return n.searchTasks[0].maxResults === 40;
        })(),
    );

    check(
        'firm search builds its own task list and default',
        (() => {
            const n = normalizeInput({
                enableSearchFirms: true,
                firmSearchMaxResultsPerTask: 15,
                firmSearchTasks: [{ state: 'Arizona', city: 'Phoenix' }],
            });
            return n.firmSearchTasks.length === 1 && n.firmSearchTasks[0].maxResults === 15;
        })(),
    );

    check(
        'no tasks → the search feature is not enabled',
        getEnabledFeatures(normalizeInput({ enableSearchLawyers: true })).length === 0,
    );

    // Inputs saved by earlier versions used three parallel lists — still honored.
    check(
        'legacy list input still builds the same task set',
        (() => {
            const n = normalizeInput({
                enableSearchLawyers: true,
                searchPracticeAreas: ['personal injury'],
                searchStates: ['California'],
                searchCities: ['Los Angeles', 'San Diego'],
                searchMaxResultsPerCombination: 30,
            });
            return (
                n.searchTasks.length === 2 &&
                n.searchTasks.every((t) => t.maxResults === 30) &&
                n.searchTasks[0].city === 'Los Angeles'
            );
        })(),
    );

    check(
        'legacy override table is still resolved for old inputs',
        (() => {
            const n = normalizeInput({
                enableSearchLawyers: true,
                searchPracticeAreas: ['personal injury'],
                searchStates: ['Florida'],
                searchCities: ['Miami', 'Tampa'],
                searchMaxResultsPerCombination: 25,
                searchCombinationLimits: [{ city: 'Miami', maxResults: 500 }],
            });
            return n.searchTasks[0].maxResults === 500 && n.searchTasks[1].maxResults === 25;
        })(),
    );

    check(
        'new task rows support state + city with no practice area',
        (() => {
            const n = normalizeInput({
                enableSearchLawyers: true,
                searchTasks: [
                    { state: 'Florida', city: 'Miami' },
                    { state: 'Florida', city: 'Tampa' },
                ],
            });
            return (
                n.searchTasks.length === 2 &&
                n.searchTasks[0].city === 'Miami' &&
                !n.searchTasks[0].practiceArea
            );
        })(),
    );

    check(
        'legacy resolver: first matching override wins, case-insensitive',
        resolveCombinationLimit(
            { practiceArea: 'personal injury', state: 'California', city: 'Los Angeles' },
            100,
            [{ state: 'california', city: 'LOS ANGELES', maxResults: 7 }],
        ) === 7,
    );

    // ---------------------------------------------------------------------------
    // 10) Result parsing — real rows in, nothing invented
    // ---------------------------------------------------------------------------
    console.log('\n[10] Result parsing');

    // Mirrors a real result set: a paid placement whose first link inside the row
    // is an empty image link, an organic result, and unrelated profile links that
    // live elsewhere on the page (which must never become rows).
    const resultsHtml = `
        <div class="fl-serp-card topspot">
            <a class="fl-serp-card-image-link directory_profile" href="https://lawyers.findlaw.com/florida/miami/paid-firm-AAA1/"></a>
            <h2 class="fl-serp-card-title-wrapper">
                <a class="fl-serp-card-title directory_profile" href="https://lawyers.findlaw.com/florida/miami/paid-firm-AAA1/">Paid Firm, P.A.</a>
            </h2>
            <div class="fl-serp-card-location">100 Brickell Ave., Miami, FL 33131</div>
            <p class="fl-serp-card-text"><span>Personal Injury Lawyers</span></p>
            <a class="directory_phone" href="tel:+13055550101">Call Now</a>
            <a class="directory_website" href="https://paidfirm.com/?adSubId=99">Visit Website</a>
        </div>
        <li class="fl-serp-card organic">
            <h2 class="fl-serp-card-title-wrapper">
                <a class="fl-serp-card-title directory_profile" href="https://lawyers.findlaw.com/florida/miami/honest-law-LLC2/">Honest Law Group</a>
            </h2>
            <div class="fl-serp-card-location">200 Ocean Dr., Miami Beach, FL 33139</div>
            <p class="fl-serp-card-text"><span>Family Law Attorneys</span></p>
            <a class="fl-serp-card-reviews-link directory-view-reviews" href="https://lawyers.findlaw.com/florida/miami/honest-law-LLC2/">13 Reviews</a>
            <a class="directory_website" href="https://www.internetbrands.com/ibterms">Website</a>
        </li>
        <footer>
            <a class="directory_profile" href="https://lawyers.findlaw.com/florida/stuart/unrelated-firm-ZZZ9/">Unrelated Firm</a>
            <a href="https://lawyers.findlaw.com/lawyer/help/">Support</a>
        </footer>
    `;
    const parsedRows = parseSerpCards(cheerio.load(resultsHtml), 'https://lawyers.findlaw.com/personal-injury-plaintiff/florida/miami/');

    check(
        'only real rows become records (page furniture never does)',
        parsedRows.length === 2,
        `parsed ${parsedRows.length}`,
    );
    check(
        'the paid placement is read from its title link, not its empty image link',
        parsedRows[0]?.name === 'Paid Firm, P.A.',
        `name: ${parsedRows[0]?.name}`,
    );
    check(
        'the organic result is read too',
        parsedRows[1]?.name === 'Honest Law Group',
        `name: ${parsedRows[1]?.name}`,
    );
    check(
        'city, state and ZIP come from the row itself',
        parsedRows[0]?.city === 'Miami' && parsedRows[0]?.state === 'FL' && parsedRows[0]?.zipCode === '33131',
        `${parsedRows[0]?.city} / ${parsedRows[0]?.state} / ${parsedRows[0]?.zipCode}`,
    );
    check(
        'a directory-owned "website" link is rejected, a real one is kept',
        parsedRows[0]?.website === 'https://paidfirm.com' && parsedRows[1]?.website === null,
        `${parsedRows[0]?.website} | ${parsedRows[1]?.website}`,
    );
    check(
        'speciality text is cleaned',
        parsedRows[0]?.mainPracticeArea === 'Personal Injury' && parsedRows[1]?.mainPracticeArea === 'Family Law',
        `${parsedRows[0]?.mainPracticeArea} | ${parsedRows[1]?.mainPracticeArea}`,
    );
    check('phone is normalised from the row', parsedRows[0]?.phone === '(305) 555-0101', `phone: ${parsedRows[0]?.phone}`);
    check('the unrelated footer listing is not picked up', !parsedRows.some((r) => /Unrelated/i.test(r.name ?? '')));

    check(
        'directory-owned hosts are recognised by host, not substring',
        isDirectoryOwned('https://www.internetbrands.com/ibterms') &&
            isDirectoryOwned('https://www.reddit.com/r/FindLawAnswers/') &&
            isDirectoryOwned('https://lawyers.findlaw.com/florida/miami/x/') &&
            !isDirectoryOwned('https://www.gwhslaw.com/') &&
            !isDirectoryOwned('https://mylawfirm.com/google-analytics'),
    );

    check(
        'award legends are dropped, real honours kept',
        (() => {
            const cleaned = cleanAwardList([
                'Platinum: This award is granted to attorneys who have received at least 10 client reviews',
                'Kibbey, Barbara On a Super Lawyers® List',
                'kibbey, barbara on a super lawyers® list',
                'Board Certified in Civil Trial Law',
            ]);
            return (
                cleaned?.length === 1 && cleaned[0] === 'Board Certified in Civil Trial Law'
            );
        })(),
    );

    check(
        'further result sets are addressed correctly',
        withDepth('/florida/miami/', 1) === 'https://lawyers.findlaw.com/florida/miami/' &&
            withDepth('/florida/miami/', 3) === 'https://lawyers.findlaw.com/florida/miami/?page=3',
    );

    // ---------------------------------------------------------------------------
    // 11) A statewide task completes instead of walking a whole state
    // ---------------------------------------------------------------------------
    console.log('\n[11] Statewide task');

    {
        const cityNames = ['albany', 'amsterdam', 'auburn', 'batavia', 'binghamton'];
        const hubHtml = `<ul>${cityNames
            .map((c) => `<a href="/criminal-law/new-york/${c}/">${c}</a>`)
            .join('')}</ul>`;
        const cityHtml = (city: string) =>
            `<ul>${[1, 2, 3]
                .map(
                    (n) =>
                        `<li class="fl-serp-card"><a class="fl-serp-card-title directory_profile" ` +
                        `href="https://lawyers.findlaw.com/new-york/${city}/firm-${city}-${n}/">${city} Law ${n}</a></li>`,
                )
                .join('')}</ul>`;

        let hubReads = 0;
        let cityReads = 0;
        const fakeClient = {
            fetchCheerio: async (url: string) => {
                const segments = new URL(url).pathname.split('/').filter(Boolean);
                if (segments.length <= 2) {
                    hubReads += 1;
                    return cheerio.load(hubHtml);
                }
                cityReads += 1;
                return cheerio.load(cityHtml(segments[segments.length - 1]));
            },
            fetchHtml: async () => '',
            fetchWebsiteHtml: async () => null,
            openSiteVisit: () => async () => null,
            totalRequests: 0,
        } as unknown as FindLawClient;

        const pushed: DatasetRecord[] = [];
        const lines: string[] = [];
        await runSearchLawyersFeature(
            normalizeInput({
                enableSearchLawyers: true,
                enableLeadDetails: false,
                searchDepth: 3,
                searchTasks: [{ practiceArea: 'criminal defense', state: 'New York', maxResults: 2 }],
            }),
            fakeClient,
            {
                pushData: async (record) => {
                    pushed.push(record);
                    return true;
                },
                log: { info: (m) => lines.push(m), warning: () => {}, error: () => {} },
            },
            new RunState(10_000),
        );

        check(
            'a statewide task stops at its own cap',
            pushed.length === 2 && new Set(pushed.map((r) => r.url)).size === 2,
            `pushed ${pushed.length}`,
        );
        check(
            'a small cap reads one city page, not the whole state',
            hubReads === 1 && cityReads === 1,
            `state pages: ${hubReads}, city pages: ${cityReads}`,
        );
        check(
            'statewide progress is reported so a run never looks hung',
            lines.some((l) => l.includes('reading 1 city page')) &&
                lines.some((l) => l.includes('task limit reached')),
            lines.join(' | ').slice(0, 200),
        );

        // A state whose pages yield nothing must not be re-walked once per depth:
        // that is the difference between a finished run and one that grinds.
        let emptyCityReads = 0;
        const emptyClient = {
            fetchCheerio: async (url: string) => {
                const segments = new URL(url).pathname.split('/').filter(Boolean);
                if (segments.length > 2) emptyCityReads += 1;
                return cheerio.load(segments.length <= 2 ? hubHtml : '<ul></ul>');
            },
            fetchHtml: async () => '',
            fetchWebsiteHtml: async () => null,
            openSiteVisit: () => async () => null,
            totalRequests: 0,
        } as unknown as FindLawClient;

        const emptyLines: string[] = [];
        await runSearchLawyersFeature(
            normalizeInput({
                enableSearchLawyers: true,
                enableLeadDetails: false,
                searchDepth: 10,
                searchTasks: [{ practiceArea: 'criminal defense', state: 'New York', maxResults: 50 }],
            }),
            emptyClient,
            {
                pushData: async () => true,
                log: { info: (m) => emptyLines.push(m), warning: () => {}, error: () => {} },
            },
            new RunState(10_000),
        );

        check(
            'an empty state is walked once, not once per depth',
            emptyCityReads <= cityNames.length &&
                emptyLines.some((l) => l.includes('no further results for this task')),
            `city pages read: ${emptyCityReads} (10 depths would multiply this)`,
        );
    }

    console.log(failures === 0 ? '\nAll stub checks passed ✅' : `\n${failures} check(s) FAILED ❌`);
    process.exit(failures === 0 ? 0 : 1);
})();
