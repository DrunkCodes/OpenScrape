/**
 * Offline smoke test — validates parsing and validation without network access.
 * Run: npm run test:smoke
 */
import {
    businessIdFromUrl,
    canonicalPhone,
    isCitysearchUrl,
    normalizePhoneList,
    parseDetailJson,
    parseReviewsJson,
    parseSearchItems,
} from './utils/mapping.js';
import { validateInput } from './runner.js';

let failures = 0;

function check(label: string, condition: boolean, detail?: unknown): void {
    if (condition) {
        console.log(`  ok  ${label}`);
    } else {
        failures += 1;
        console.log(`FAIL  ${label}${detail !== undefined ? ` :: ${JSON.stringify(detail)}` : ''}`);
    }
}

/* ── Primitives ─────────────────────────────────────────────── */
check('phone canonical 10', canonicalPhone('917-997-7507') === '(917) 997-7507');
check('phone canonical intl', canonicalPhone('+16468378486') === '(646) 837-8486');
check('phone dedupe by number', JSON.stringify(normalizePhoneList(['+1 (718) 783-4621', '(718) 783-4621', '(347) 395-4715'], '(347) 395-4715')) === JSON.stringify(['(718) 783-4621']));
check('business id from profile url', businessIdFromUrl('https://www.citysearch.com/profile/18581644') === '18581644');
check('citysearch url valid', isCitysearchUrl('https://www.citysearch.com/profile/18581644') === true);
check('citysearch url rejects foreign', isCitysearchUrl('https://example.com/x') === false);

/* ── Search items ───────────────────────────────────────────── */
const search = parseSearchItems([
    { importedListing: { importedListing: { importedListingId: 18581644, listingId: 13375078, listingName: 'Ny Plumber', listingType: 'LOCATION', street1: '33 W 19th St', street2: null, city: 'New York', stateOrProvince: 'NY', postalCode: '10011', organicPhone: '+16468378486', services: [{ id: 1, name: 'Plumbers' }, { id: 2, name: 'Drain Cleaning' }, { id: 1, name: 'Plumbers' }] } } },
    { importedListing: {} },
    { importedListing: { importedListing: { importedListingId: 1, listingId: 2, listingName: '   ', city: 'X', stateOrProvince: 'NY' } } },
]);
check('search: one valid business', search.businesses.length === 1, search.businesses.length);
check('search: name', search.businesses[0]?.businessName === 'Ny Plumber');
check('search: url', search.businesses[0]?.url === 'https://www.citysearch.com/profile/18581644');
check('search: phone', search.businesses[0]?.phone === '(646) 837-8486');
check('search: address', search.businesses[0]?.streetAddress === '33 W 19th St' && search.businesses[0]?.city === 'New York' && search.businesses[0]?.state === 'NY' && search.businesses[0]?.postalCode === '10011');
check('search: dedup categories', JSON.stringify(search.businesses[0]?.categories) === JSON.stringify(['Plumbers', 'Drain Cleaning']));

/* ── Detail ─────────────────────────────────────────────────── */
const detail = parseDetailJson({
    id: 18581644,
    name: 'Ny Plumber',
    teaser: null,
    address: { street: '33 W 19th St', city: 'New York', state: 'NY', postal_code: '10011', latitude: null, longitude: null },
    contact_info: { display_phone: '+16468378486', display_url: null, social_media: null },
    urls: { profile_url: 'https://www.citysearch.com/profile/18581644', website_url: null },
    categories: [{ name_id: 11574, name: 'Keys', primary: false }],
    business_hours: '24 / 7',
    years_in_business: null,
}, 'https://www.citysearch.com/profile/18581644');
check('detail: name', detail.businessName === 'Ny Plumber');
check('detail: phone', detail.phone === '(646) 837-8486');
check('detail: hours', JSON.stringify(detail.hours) === JSON.stringify({ hours: '24 / 7' }));
check('detail: categories', JSON.stringify(detail.categories) === JSON.stringify(['Keys']));

/* ── Reviews ────────────────────────────────────────────────── */
const reviewPage = parseReviewsJson({
    '18581644': [
        { review_id: 3040943, listing_id: 13375078, imported_listing_id: 18581644, body: 'Great service, fixed my sink fast.', score: 0, created_date: '2011-02-08T13:28:52.000+00:00', creator: 'Adamsa44', title: 'Good priced repair', attribution_source: '2' },
        { review_id: 3040940, body: 'Came within an hour, very nice.', score: 5, created_date: '2011-04-13T08:09:37.000+00:00', creator: 'AnnamarieJones', title: 'Reliable', attribution_source: '2' },
    ],
}, '18581644');
check('reviews: two parsed', reviewPage.reviews.length === 2);
check('reviews: author', reviewPage.reviews[0]?.author === 'Adamsa44');
check('reviews: zero score maps to null', reviewPage.reviews[0]?.rating === null);
check('reviews: nonzero kept', reviewPage.reviews[1]?.rating === 5);
check('reviews: text', reviewPage.reviews[0]?.text === 'Great service, fixed my sink fast.');

/* ── Validation ─────────────────────────────────────────────── */
function expectError(label: string, input: Parameters<typeof validateInput>[0], fragment: string): void {
    try {
        validateInput(input);
        check(label, false, 'no error thrown');
    } catch (error) {
        const message = error instanceof Error ? error.message : '';
        check(label, message.includes(fragment), message);
    }
}

expectError('validate: no features', { enableBusinessSearch: false }, 'No features enabled');
expectError('validate: search terms', { enableBusinessSearch: true, searchTerms: [], searchLocations: ['Austin, TX'] }, 'searchTerms is empty');
expectError('validate: search locations', { enableBusinessSearch: true, searchTerms: ['plumber'], searchLocations: [] }, 'searchLocations is empty');
expectError('validate: details urls', { enableBusinessSearch: false, enableBusinessDetails: true, businessUrls: [] }, 'businessUrls is empty');
expectError('validate: reviews urls', { enableBusinessSearch: false, enableReviews: true, reviewBusinessUrls: [] }, 'reviewBusinessUrls is empty');
expectError('validate: scrape urls', { enableBusinessSearch: false, enableScrapeByUrl: true, scrapeUrls: [] }, 'scrapeUrls is empty');
expectError('validate: foreign url', { enableBusinessSearch: false, enableScrapeByUrl: true, scrapeUrls: ['https://example.com/x'] }, 'Invalid Citysearch URL');
expectError('validate: webhook', { enableBusinessSearch: true, searchTerms: ['plumber'], searchLocations: ['Austin, TX'], webhookUrl: 'nope' }, 'webhookUrl must be a valid');

console.log(failures === 0 ? '\nAll smoke checks passed.' : `\n${failures} smoke check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
