/**
 * Smoke test — the parts that must hold on every build.
 *
 * Run: node ./node_modules/tsx/dist/cli.mjs src/smokeTest.ts
 *
 * Covers input normalisation and validation, the free-tier gate, failure-message
 * hygiene (no links, hosts, or credentials ever reach a user), and the row
 * parsers against inline fixtures.
 */

import assert from 'node:assert/strict';
import { MAX_REVIEWS_PER_COMPANY, normalizeInput } from './normalizeInput.js';
import { getEnabledFeatures, validateInput } from './runner.js';
import { applyFreeTier } from './utils/paywall.js';
import { ClutchClientError } from './utils/clutchClient.js';
import { FailureMessages, UserFacingError, safeErrorMessage } from './utils/safeLog.js';
import { finaliseRecord, taskLabel } from './utils/mapping.js';
import {
    buildDirectoryUrl,
    cleanProfileUrl,
    extractProfileId,
    isCompanyProfileUrl,
    normalizeLocation,
    normalizeService,
    withPage,
} from './utils/urls.js';
import { mergeRecord, parseBand, parseDirectoryPage, parseMoney, parseReviews } from './utils/parse.js';

let passed = 0;
const failures: string[] = [];

function test(name: string, fn: () => void): void {
    try {
        fn();
        passed += 1;
        console.log(`  ok  ${name}`);
    } catch (error) {
        failures.push(name);
        console.error(`  FAIL ${name}: ${error instanceof Error ? error.message : String(error)}`);
    }
}

/** Run a block with specific platform env vars, restoring them afterwards. */
function withEnv(vars: Record<string, string | undefined>, fn: () => void): void {
    const saved = new Map(Object.keys(vars).map((key) => [key, process.env[key]]));
    for (const [key, value] of Object.entries(vars)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
    }
    try {
        fn();
    } finally {
        for (const [key, value] of saved) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
    }
}

console.log('\n── directories ──');

test('a service slug becomes a directory path', () => {
    assert.equal(normalizeService('developers').path, 'developers');
    assert.equal(normalizeService('/agencies/digital-marketing/').path, 'agencies/digital-marketing');
    assert.equal(normalizeService('Digital Marketing Agencies').path, 'digital-marketing-agencies');
});

test('a full directory link is accepted, a company link is not', () => {
    assert.equal(normalizeService('https://clutch.co/developers/new-york').path, 'developers/new-york');
    assert.equal(normalizeService('https://clutch.co/profile/simform').error, 'profile_link');
    assert.equal(normalizeService('https://example.com/developers').error, 'not_a_directory_link');
});

test('markets drop the qualifier and honour aliases', () => {
    assert.equal(normalizeLocation('New York, NY'), 'new-york');
    assert.equal(normalizeLocation('Chicago, Illinois'), 'chicago');
    assert.equal(normalizeLocation('New York City'), 'new-york');
    assert.equal(normalizeLocation('United States'), '');
    assert.equal(normalizeLocation('United Kingdom'), 'uk');
    assert.equal(normalizeLocation('  '), '');
});

test('directory links build and paginate cleanly', () => {
    assert.equal(
        buildDirectoryUrl({ servicePath: 'developers', location: 'new-york' }),
        'https://clutch.co/developers/new-york',
    );
    assert.equal(
        buildDirectoryUrl({ servicePath: 'developers', location: 'new-york', page: 3 }),
        'https://clutch.co/developers/new-york?page=3',
    );
    assert.equal(withPage('https://clutch.co/developers/new-york?page=2', 1), 'https://clutch.co/developers/new-york');
});

test('company links are recognised and canonicalised', () => {
    assert.ok(isCompanyProfileUrl('https://clutch.co/profile/simform'));
    assert.ok(!isCompanyProfileUrl('https://clutch.co/profile/redirect?pid=1'));
    assert.ok(!isCompanyProfileUrl('https://clutch.co/developers/new-york'));
    assert.equal(cleanProfileUrl('https://clutch.co/profile/simform?page=2#reviews'), 'https://clutch.co/profile/simform');
    assert.equal(extractProfileId('https://clutch.co/profile/simform'), 'simform');
});

console.log('\n── parsers ──');

test('bands and money read published values', () => {
    assert.deepEqual(parseBand('10 - 49'), { min: 10, max: 49 });
    assert.deepEqual(parseBand('1,000 - 9,999'), { min: 1000, max: 9999 });
    assert.deepEqual(parseBand('1'), { min: 1, max: 1 });
    assert.deepEqual(parseBand(undefined), {});
    assert.equal(parseMoney('$25,000+'), 25000);
    assert.equal(parseMoney('Undisclosed'), undefined);
});

test('a listing page yields one row per company card', () => {
    const html = `<html><body>
      <ul id="providers__list">
        <li><div class="provider provider-row sponsor" data-clutch-pid="42" data-title="Acme Studio">
          <a class="provider__title-link" href="https://clutch.co/profile/acme-studio">Acme Studio</a>
          <meta itemprop="telephone" content="5551234">
          <span class="sg-rating__number">4.7</span>
          <meta itemprop="reviewCount" content="31">
          <div class="provider__highlights-item min-project-size">$25,000+</div>
          <div class="provider__highlights-item hourly-rate">$50 - $99 / hr</div>
          <div class="provider__highlights-item employees-count">10 - 49</div>
          <div class="provider__highlights-item location"><span itemprop="address">Austin, TX</span></div>
          <span class="provider__verified-mark">Premier Verified</span>
          <div class="provider__services-list">
            <div class="provider__services-list-item">60% Custom Software Development</div>
            <div class="provider__services-list-item">40% Web Development +3 services</div>
          </div>
        </div></li>
        <li><div class="provider provider-row" data-clutch-pid="43" data-title="Paid Placement Co">
          <a class="provider__title-link" href="https://r.clutch.co/redirect?pid=43">Paid Placement Co</a>
          <a class="directory_profile" href="/profile/paid-placement-co">Paid Placement Co</a>
        </div></li>
      </ul>
      <div class="providers__list">
        <li><div class="provider provider-row" data-clutch-pid="99" data-title="Related Co">
          <a class="provider__title-link" href="https://clutch.co/profile/related-co">Related Co</a>
        </div></li>
      </div>
    </body></html>`;

    const rows = parseDirectoryPage(html, {
        service: 'developers',
        location: 'austin',
        taskIndex: 0,
        taskLabel: 'developers | Austin',
    });

    assert.equal(rows.length, 2, 'the related-companies block must not be read as results');
    const acme = rows[0]!;
    assert.equal(acme.name, 'Acme Studio');
    assert.equal(acme.profileUrl, 'https://clutch.co/profile/acme-studio');
    assert.equal(acme.profileId, '42');
    assert.equal(acme.rating, 4.7);
    assert.equal(acme.reviewCount, 31);
    assert.equal(acme.hourlyRateMin, 50);
    assert.equal(acme.hourlyRateMax, 99);
    assert.equal(acme.minProjectSizeValue, 25000);
    assert.equal(acme.employeesMin, 10);
    assert.equal(acme.location, 'Austin, TX');
    assert.equal(acme.verificationLevel, 'Premier Verified');
    assert.equal(acme.sponsored, true);
    assert.deepEqual(acme.services, ['Custom Software Development', 'Web Development']);

    // A paid placement routes its headline link through a redirect; the card's
    // own company link must still be found.
    assert.equal(rows[1]!.profileUrl, 'https://clutch.co/profile/paid-placement-co');
});

test('reviews read title, metrics, services, and quote', () => {
    const html = `<html><body>
      <div class="profile-review" data-review-id="777">
        <div class="profile-review__header"><h3>Platform Rebuild for Fintech</h3></div>
        <ul class="data--list">
          <li class="data--item"><span class="profile-review__data-item">Custom Software Development</span></li>
          <li class="data--item">$50,000 to $199,999</li>
          <li class="data--item">Jan. - Aug. 2025</li>
        </ul>
        <div class="sg-rating__number">4.5</div>
        <div class="profile-review__rating-metrics"><dl><dt>Quality</dt><dd>5.0</dd></dl>
          <dl><dt>Schedule</dt><dd>4.0</dd></dl><dl><dt>Cost</dt><dd>4.5</dd></dl>
          <dl><dt>Willing to Refer</dt><dd>5.0</dd></dl></div>
        <div class="profile-review__date">Mar 4, 2026</div>
        <div class="reviewer_position">CTO, Fintech</div>
        <div class="reviewer_card--name">Dana Reed</div>
        <div class="profile-review__reviewer-verification-badge"><span>Verified</span></div>
        <div class="profile-review__quote"><p>"They shipped on time."</p></div>
        <div class="profile-review__text">Rebuilt the platform end to end.</div>
      </div>
    </body></html>`;

    const reviews = parseReviews(html);
    assert.equal(reviews.length, 1);
    const review = reviews[0]!;
    assert.equal(review.reviewId, '777');
    assert.equal(review.rating, 4.5);
    assert.equal(review.metrics?.quality, 5);
    assert.equal(review.metrics?.willingToRefer, 5);
    assert.equal(review.verified, true);
    assert.equal(review.date, 'Mar 4, 2026');
    assert.deepEqual(review.services, ['Custom Software Development']);
});

test('a thin patch never erases an existing field', () => {
    const base = { name: 'Acme', location: 'Austin, TX', services: ['A'] };
    const merged = mergeRecord(base, { location: '', services: [], name: 'Acme Inc' });
    assert.equal(merged.location, 'Austin, TX');
    assert.deepEqual(merged.services, ['A']);
    assert.equal(merged.name, 'Acme Inc');
});

test('finished rows drop empty fields and lookup labels read well', () => {
    const row = finaliseRecord({ name: 'Acme', services: [], tagline: '', sponsored: false } as never);
    assert.equal('services' in row, false);
    assert.equal('tagline' in row, false);
    assert.equal(row.sponsored, false);
    assert.equal(taskLabel({ service: 'developers', location: 'new-york' }), 'developers | new-york');
    assert.equal(taskLabel({ service: 'developers', location: '' }), 'developers');
});

console.log('\n── input normalisation ──');

test('an empty input still runs the demo lookup', () => {
    const input = normalizeInput({});
    assert.equal(input.enableCompanySearch, true);
    assert.equal(input.searchTasks.length, 1);
    assert.equal(input.searchTasks[0]!.service, 'developers');
});

test('an emptied lookup list is preserved so validation can name it', () => {
    const input = normalizeInput({ searchTasks: [] });
    assert.equal(input.searchTasks.length, 0);
});

test('review depth is clamped to the supported range', () => {
    assert.equal(normalizeInput({}).reviewsPerCompany, 10);
    assert.equal(normalizeInput({ reviewsPerCompany: 0 }).reviewsPerCompany, 1);
    assert.equal(normalizeInput({ reviewsPerCompany: 99_999 }).reviewsPerCompany, MAX_REVIEWS_PER_COMPANY);
    assert.equal(normalizeInput({ concurrency: 99 }).concurrency, 4);
});

console.log('\n── validation ──');

test('each feature and its required fields are validated', () => {
    const base = normalizeInput({ searchTasks: [{ service: 'developers' }] });

    const noFeatures = normalizeInput({ enableCompanySearch: false, searchTasks: [] });
    assert.throws(() => validateInput(noFeatures), (error: unknown) => {
        assert.ok(error instanceof UserFacingError);
        assert.match(error.message, /No features enabled/);
        return true;
    });

    const enrichOnly = normalizeInput({
        enableCompanySearch: false,
        enableCompanyDetails: true,
        enableReviews: true,
        enableLeadDetails: true,
    });
    assert.throws(() => validateInput(enrichOnly), (error: unknown) => {
        assert.ok(error instanceof UserFacingError);
        assert.match(error.message, /Company search/);
        return true;
    });

    const emptyTasks = normalizeInput({ enableCompanySearch: true, searchTasks: [] });
    assert.throws(() => validateInput(emptyTasks), (error: unknown) => {
        assert.ok(error instanceof UserFacingError);
        assert.match(error.message, /lookup list is empty/);
        return true;
    });

    const taskWithoutService = normalizeInput({ enableCompanySearch: true, searchTasks: [{ location: 'Austin' }] });
    assert.throws(() => validateInput(taskWithoutService), (error: unknown) => {
        assert.ok(error instanceof UserFacingError);
        assert.match(error.message, /needs a service/);
        return true;
    });

    const urlsWithoutLinks = normalizeInput({
        enableCompanySearch: true,
        searchTasks: [{ service: 'developers' }],
        enableScrapeByUrl: true,
        scrapeUrls: [],
    });
    assert.throws(() => validateInput(urlsWithoutLinks), (error: unknown) => {
        assert.ok(error instanceof UserFacingError);
        assert.match(error.message, /link list is empty/);
        return true;
    });

    const badWebhook = normalizeInput({
        enableCompanySearch: true,
        searchTasks: [{ service: 'developers' }],
        webhookUrl: 'not-a-link',
    });
    assert.throws(() => validateInput(badWebhook), { name: 'UserFacingError' });

    // A valid run passes.
    validateInput(base);
    assert.deepEqual(getEnabledFeatures(base), ['company_search']);
});

console.log('\n── free-tier gate ──');

test('local dev is never gated', () => {
    withEnv({ APIFY_USER_IS_PAYING: undefined, APIFY_USER_PRICING_TIER: undefined }, () => {
        const gate = applyFreeTier(10_000);
        assert.equal(gate.detected, false);
        assert.equal(gate.limited, false);
        assert.equal(gate.effectiveMaxItems, 10_000);
    });
});

test('a free user is capped to the free sample', () => {
    withEnv({ APIFY_USER_IS_PAYING: 'false', APIFY_USER_PRICING_TIER: 'FREE' }, () => {
        const gate = applyFreeTier(10_000);
        assert.equal(gate.detected, true);
        assert.equal(gate.isPaying, false);
        assert.equal(gate.limited, true);
        assert.equal(gate.freeTierMaxItems, 2);
        assert.equal(gate.effectiveMaxItems, 2);
    });
});

test('a free user is blocked only in block mode', () => {
    withEnv({ APIFY_USER_IS_PAYING: 'false', APIFY_USER_PRICING_TIER: 'FREE', FREE_TIER_MODE: 'block' }, () => {
        const gate = applyFreeTier(10_000);
        assert.equal(gate.blocked, true);
        assert.equal(gate.effectiveMaxItems, 0);
    });
});

test('a paying user runs uncapped', () => {
    withEnv({ APIFY_USER_IS_PAYING: 'true', APIFY_USER_PRICING_TIER: undefined }, () => {
        const gate = applyFreeTier(500);
        assert.equal(gate.detected, true);
        assert.equal(gate.isPaying, true);
        assert.equal(gate.effectiveMaxItems, 500);
    });
});

test('a paid tier without the flag also counts as paying', () => {
    withEnv({ APIFY_USER_IS_PAYING: undefined, APIFY_USER_PRICING_TIER: 'GOLD' }, () => {
        assert.equal(applyFreeTier(50).isPaying, true);
    });
});

console.log('\n── failure hygiene ──');

test('no failure message can leak a link, host, or identity', () => {
    const forbidden = [
        'http://',
        'https://',
        'gw.dataimpulse',
        'dataimpulse',
        'clutch.co',
        'proxy',
        'credentials',
        'cookie',
        'header',
        'endpoint',
        'API',
        'GraphQL',
        'selector',
        'DOM',
        'cheerio',
        'undici',
        'got-scraping',
        'pagination',
        'anti-bot',
    ];

    const cases: unknown[] = [
        new ClutchClientError('refused', 403),
        new ClutchClientError('missing', 404),
        new ClutchClientError('busy', 429),
        new ClutchClientError('server', 503),
        new ClutchClientError('boom'),
        new UserFacingError('Turn on Company search.'),
        new Error(
            'connect ECONNREFUSED 127.0.0.1:8080 while requesting https://gw.dataimpulse.com:10000 via user:pass',
        ),
        new Error('Request timed out for https://clutch.co/developers?page=2 after 45000ms'),
        new Error('getaddrinfo ENOTFOUND gateway.internal.example'),
        new Error('self-signed certificate in certificate chain'),
        new Error('unexpected 500 from https://r.clutch.co/redirect?pid=1&x=2'),
        undefined,
        'a bare string',
        { weird: true },
    ];

    for (const error of cases) {
        const message = safeErrorMessage(error);
        assert.ok(message.length > 0, 'every failure has a message');
        for (const term of forbidden) {
            assert.ok(
                !message.toLowerCase().includes(term.toLowerCase()),
                `"${message}" leaks "${term}"`,
            );
        }
    }

    assert.equal(safeErrorMessage(new ClutchClientError('x')), FailureMessages.failed);
    assert.equal(
        safeErrorMessage(new Error('Request timed out')),
        FailureMessages.timeout,
    );
});

console.log('\n── results ──');
if (failures.length) {
    console.error(`${failures.length} failing check(s): ${failures.join('; ')}`);
    process.exit(1);
}
console.log(`All ${passed} checks passed.`);
