/**
 * Offline smoke test — no network. Exercises the pure logic: input
 * normalization, validation, paywall gating and page parsing.
 * Run: npm run test:smoke
 */
import assert from 'node:assert/strict';
import { normalizeInput } from './normalizeInput.js';
import { validateInput } from './runner.js';
import { parseCachedSession } from './utils/sessionCache.js';
import { applyFreeTier } from './utils/paywall.js';
import {
    companyDetailPatch,
    companyFromListingUnit,
    extractNextData,
    parseReviewPage,
    parseSearchPage,
} from './utils/parse.js';
import { toDomain, searchUrl, categoryUrl, profileUrl } from './utils/slugs.js';

function check(name: string, fn: () => void): void {
    try {
        fn();
        console.log(`  ok   ${name}`);
    } catch (error) {
        console.error(`  FAIL ${name}`);
        throw error;
    }
}

console.log('Slugs');
check('toDomain handles profile links', () => {
    assert.equal(toDomain('https://www.trustpilot.com/review/stripe.com?page=2'), 'stripe.com');
});
check('toDomain handles bare domains', () => {
    assert.equal(toDomain('WWW.Amazon.co.uk/'), 'amazon.co.uk');
});
check('urls are well formed', () => {
    assert.equal(searchUrl('stripe', 2), 'https://www.trustpilot.com/search?query=stripe&page=2');
    assert.equal(categoryUrl('Electronics & Technology'), 'https://www.trustpilot.com/categories/electronics_technology');
    assert.equal(profileUrl('stripe.com'), 'https://www.trustpilot.com/review/stripe.com');
});

console.log('Parsing');
check('extractNextData reads embedded state', () => {
    const html = '<script id="__NEXT_DATA__" type="application/json">{"props":{"pageProps":{"query":"stripe"}}}</script>';
    const data = extractNextData(html);
    assert.equal((data?.props as Record<string, unknown>)?.pageProps ? 'ok' : '', 'ok');
});
check('companyFromListingUnit maps a card', () => {
    const record = companyFromListingUnit(
        {
            businessUnitId: 'abc',
            displayName: 'Stripe',
            identifyingName: 'stripe.com',
            stars: 1.5,
            trustScore: 1.6,
            numberOfReviews: 17510,
            location: { city: 'San Francisco', country: 'United States' },
            contact: { website: 'https://stripe.com', email: null, phone: null },
            categories: [{ categoryId: 'payment_service', displayName: 'Payment Service', isPrimary: true }],
        },
        { featureType: 'search', query: 'stripe' },
    );
    assert.equal(record.name, 'Stripe');
    assert.equal(record.rating, 1.6);
    assert.equal(record.reviewCount, 17510);
    assert.deepEqual(record.categories, ['Payment Service']);
    assert.equal(record.primaryCategory, 'Payment Service');
});
check('parseSearchPage returns companies + pagination', () => {
    const pageProps = {
        businessUnits: [
            { businessUnitId: 'a', displayName: 'A', identifyingName: 'a.com', trustScore: 4.5, numberOfReviews: 10 },
        ],
        pagination: { currentPage: 1, totalPages: 3, totalResults: 25, pageSize: 10 },
    };
    const { companies, pagination } = parseSearchPage(pageProps, { featureType: 'search' });
    assert.equal(companies.length, 1);
    assert.equal(pagination?.totalPages, 3);
    assert.equal(pagination?.totalResults, 25);
});
check('companyDetailPatch reads the full profile', () => {
    const patch = companyDetailPatch({
        id: 'x',
        displayName: 'Stripe',
        identifyingName: 'stripe.com',
        trustScore: 1.6,
        numberOfReviews: 17510,
        numberOfReviewsLast12Months: 1123,
        websiteUrl: 'https://stripe.com',
        countryCode: 'US',
        isClaimed: true,
        verification: { verifiedPaymentMethod: true },
        contactInfo: { address: '510 Townsend Street', city: 'San Francisco', zipCode: '94103', country: 'US' },
    });
    assert.equal(patch.detailsFetched, true);
    assert.equal(patch.reviewCountLast12Months, 1123);
    assert.equal(patch.city, 'San Francisco');
    assert.equal(patch.verification?.verifiedPaymentMethod, true);
});
check('parseReviewPage maps reviews', () => {
    const reviews = parseReviewPage(
        {
            reviews: [
                {
                    id: 'r1',
                    rating: 1,
                    title: 'Bad',
                    text: 'Very bad',
                    language: 'en',
                    likes: 0,
                    source: 'Organic',
                    dates: { publishedDate: '2026-10-02T00:43:11.000Z' },
                    consumer: { id: 'c1', displayName: 'Jane', numberOfReviews: 2, countryCode: 'US' },
                    labels: { verification: { isVerified: false } },
                },
            ],
        },
        { companyId: 'x', companyName: 'Stripe', companyDomain: 'stripe.com' },
    );
    assert.equal(reviews.length, 1);
    assert.equal(reviews[0].author, 'Jane');
    assert.equal(reviews[0].rating, 1);
    assert.equal(reviews[0].companyDomain, 'stripe.com');
});

console.log('Input + gate');
check('normalizeInput applies demo defaults', () => {
    const input = normalizeInput({ enableCompanySearch: true, searchTasks: [{ query: 'airbnb' }] });
    assert.equal(input.searchMaxResults, 10);
    assert.equal(input.searchTasks[0].maxResults, 10);
    assert.equal(input.enableCompanyDetails, true);
    assert.equal(input.concurrency, 8);
});
check('cached session parsing is tolerant', () => {
    assert.equal(parseCachedSession({ cookie: 'aws-waf-token=abc' }), 'aws-waf-token=abc');
    assert.equal(parseCachedSession({ cookie: '  ' }), undefined);
    assert.equal(parseCachedSession({}), undefined);
    assert.equal(parseCachedSession(null), undefined);
    assert.equal(parseCachedSession('aws-waf-token=abc'), undefined);
});
check('validateInput rejects an empty search feature', () => {
    const input = normalizeInput({ enableCompanySearch: true, searchTasks: [] });
    assert.throws(() => validateInput(input), /no search tasks/i);
});
check('free tier clamps to 2 items', () => {
    process.env.APIFY_USER_IS_PAYING = 'false';
    process.env.APIFY_USER_PRICING_TIER = 'FREE';
    const gated = applyFreeTier(1000);
    assert.equal(gated.limited, true);
    assert.equal(gated.effectiveMaxItems, 2);
    delete process.env.APIFY_USER_IS_PAYING;
    delete process.env.APIFY_USER_PRICING_TIER;
});
check('paying user is not gated', () => {
    process.env.APIFY_USER_IS_PAYING = 'true';
    const gated = applyFreeTier(1000);
    assert.equal(gated.limited, false);
    assert.equal(gated.effectiveMaxItems, 1000);
    delete process.env.APIFY_USER_IS_PAYING;
});

console.log('\nSmoke test passed.');
