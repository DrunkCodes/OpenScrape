/**
 * Offline smoke test — input normalization, feature validation, the
 * free-tier gate, and record mapping. No network access.
 * Run: npm run test:smoke
 */
import { normalizeInput } from './normalizeInput.js';
import { validateInput } from './runner.js';
import { applyFreeTier } from './utils/paywall.js';
import { mapProduct, mapReview, mergeProductDetails } from './utils/mapping.js';
import type { NormalizedInput } from './types.js';

let failures = 0;

function check(name: string, fn: () => void): void {
    try {
        fn();
        console.log(`ok   - ${name}`);
    } catch (error) {
        failures += 1;
        console.log(`FAIL - ${name}: ${error instanceof Error ? error.message : String(error)}`);
    }
}

function expectError(name: string, fn: () => void, part: string): void {
    check(name, () => {
        try {
            fn();
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            if (!message.includes(part)) throw new Error(`wrong message: ${message}`);
            return;
        }
        throw new Error('expected an error but none was thrown');
    });
}

function base(): NormalizedInput {
    return normalizeInput({
        enableProductSearch: true,
        searchTasks: [{ query: 'crm software', maxResults: 10 }],
    });
}

/* ── Normalization ─────────────────────────────────────────────── */
check('normalize: demo keywords + default caps', () => {
    const input = base();
    if (input.searchTasks.length !== 1) throw new Error('tasks');
    if (input.searchMaxResults !== 10) throw new Error('searchMaxResults');
    if (input.enableProductSearch !== true) throw new Error('productSearch');
    if (input.maxReviewsPerProduct !== 10) throw new Error('reviews cap');
});

/* ── Feature validation ────────────────────────────────────────── */
expectError('validate: all features off', () => {
    validateInput({
        ...base(),
        enableProductSearch: false,
        enableCategoryBrowse: false,
        enableReviews: false,
        enableScrapeByUrl: false,
    });
}, 'No features enabled');

expectError('validate: search without keywords', () => {
    validateInput({ ...base(), enableProductSearch: true, searchTasks: [] });
}, 'no keywords');

expectError('validate: category without categories', () => {
    validateInput({ ...base(), enableCategoryBrowse: true, categories: [] });
}, 'no categories');

expectError('validate: reviews without products', () => {
    validateInput({ ...base(), enableReviews: true, reviewProducts: [] });
}, 'no products');

expectError('validate: urls without list', () => {
    validateInput({ ...base(), enableScrapeByUrl: true, scrapeUrls: [] });
}, 'no URLs');

expectError('validate: bad webhook', () => {
    validateInput({ ...base(), webhookUrl: 'not-a-url' });
}, 'webhookUrl');

check('validate: empty input passes normalization defaults', () => {
    const input = normalizeInput({});
    if (input.enableProductSearch !== true) throw new Error('primary discovery must default on');
});

const PAY = ['APIFY_USER_IS_PAYING', 'APIFY_USER_PRICING_TIER', 'FREE_TIER_MODE', 'FREE_TIER_MAX_ITEMS'];

function cleanEnv(): void {
    for (const key of PAY) delete process.env[key];
}

/* ── Free-tier gate ────────────────────────────────────────────── */
check('paywall: local dev is uncapped and undetected', () => {
    cleanEnv();
    const applied = applyFreeTier(1000);
    if (applied.detected) throw new Error('should not detect locally');
    if (applied.effectiveMaxItems !== 1000) throw new Error('local cap changed');
});

check('paywall: free user limited to 2', () => {
    cleanEnv();
    process.env.APIFY_USER_IS_PAYING = 'false';
    process.env.APIFY_USER_PRICING_TIER = 'FREE';
    const applied = applyFreeTier(1000);
    if (!applied.detected || applied.isPaying) throw new Error('should detect free user');
    if (!applied.limited) throw new Error('should limit');
    if (applied.effectiveMaxItems !== 2) throw new Error(`cap=${applied.effectiveMaxItems}`);
});

check('paywall: free user block mode stops before work', () => {
    cleanEnv();
    process.env.APIFY_USER_IS_PAYING = 'false';
    process.env.APIFY_USER_PRICING_TIER = 'FREE';
    process.env.FREE_TIER_MODE = 'block';
    const applied = applyFreeTier(1000);
    if (!applied.blocked) throw new Error('should block');
    if (applied.effectiveMaxItems !== 0) throw new Error('cap should be 0');
});

check('paywall: paying user is uncapped', () => {
    cleanEnv();
    process.env.APIFY_USER_IS_PAYING = 'true';
    process.env.APIFY_USER_PRICING_TIER = 'GOLD';
    const applied = applyFreeTier(1000);
    if (!applied.detected || !applied.isPaying) throw new Error('should detect paying user');
    if (applied.limited || applied.blocked) throw new Error('should not gate paying user');
    if (applied.effectiveMaxItems !== 1000) throw new Error('paid cap changed');
});

check('paywall: tier alone is enough to detect paying user', () => {
    cleanEnv();
    delete process.env.APIFY_USER_IS_PAYING;
    process.env.APIFY_USER_PRICING_TIER = 'silver';
    const applied = applyFreeTier(1000);
    if (!applied.isPaying) throw new Error('silver tier should be paying');
});

/* ── Record mapping ────────────────────────────────────────────── */
check('mapping: product from structured payload', () => {
    const record = mapProduct(
        {
            name: 'Acme CRM',
            slug: 'acme-crm',
            website: 'acme.example.com',
            category: 'CRM Software',
            rating: 4.5,
            review_count: '1,234',
            alternatives: ['Beta CRM', 'Gamma CRM'],
        },
        'product_search',
        { position: 1, query: 'crm software', taskIndex: 0 },
    );
    if (record.product_name !== 'Acme CRM') throw new Error('name');
    if (record.website !== 'https://acme.example.com') throw new Error('website');
    if (record.rating !== 4.5 || record.review_count !== 1234) throw new Error('rating/count');
    if (record.alternatives.length !== 2) throw new Error('alternatives');
    if (record.search_query !== 'crm software' || record.position !== 1) throw new Error('provenance');
});

check('mapping: enrichment never drops the card', () => {
    const card = mapProduct({ name: 'Acme CRM', slug: 'acme-crm' }, 'product_search', {});
    const enriched = mergeProductDetails(card, { vendor_name: 'Acme Inc.', pricing_model: 'Subscription' });
    if (!enriched.details_fetched) throw new Error('details_fetched');
    if (enriched.vendor_name !== 'Acme Inc.') throw new Error('vendor');
    if (enriched.product_name !== 'Acme CRM') throw new Error('name lost');
    if (enriched.featureType !== 'product_search') throw new Error('feature changed');
});

check('mapping: review record', () => {
    const review = mapReview(
        { title: 'Great tool', body: 'Saves hours weekly.', rating: 5, author: 'Jane', date: '2026-09-01' },
        { slug: 'acme-crm', position: 1 },
    );
    if (review.featureType !== 'reviews') throw new Error('type');
    if (review.rating !== 5 || review.author !== 'Jane') throw new Error('fields');
    if (review.product_slug !== 'acme-crm') throw new Error('slug');
});

cleanEnv();

if (failures > 0) {
    console.error(`${failures} smoke check(s) failed`);
    process.exit(1);
}
console.log('All smoke checks passed.');

