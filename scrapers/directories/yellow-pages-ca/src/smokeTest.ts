/**
 * Network-free smoke test for the pure parts of the actor: input
 * normalization, search/listing addressing, result-card parsing, business-page
 * parsing, and contact helpers.
 *
 * Run: npm run test:smoke
 */
import { normalizeInput } from './normalizeInput.js';
import {
    classifyListingUrl,
    extractListingId,
    isYellowPagesUrl,
    listingUrlFor,
    normalizeWhere,
    resolveRedirectTarget,
    searchUrl,
    socialPlatformFor,
    toListingUrl,
} from './utils/slugs.js';
import { parseBusinessPage, parseSearchPage } from './utils/parse.js';
import { applyProfile, applyWebsiteContacts, buildSearchRecord, emptyBusinessFields } from './utils/mapping.js';
import {
    extractContactsFromHtml,
    extractEmailsFromHtml,
    extractPhonesFromHtml,
} from './utils/websiteContact.js';
import { applyFreeTier } from './utils/paywall.js';

let failures = 0;

function check(label: string, actual: unknown, expected: unknown): void {
    const ok = JSON.stringify(actual) === JSON.stringify(expected);
    if (!ok) {
        failures += 1;
        console.error(`FAIL ${label}\n  expected: ${JSON.stringify(expected)}\n  actual:   ${JSON.stringify(actual)}`);
    } else {
        console.log(`ok   ${label}`);
    }
}

// ── addressing ───────────────────────────────────────────────────────────────
check('search url page 1', searchUrl('plumber', 'Toronto, ON'), 'https://www.yellowpages.ca/search/si/1/plumber/Toronto%2C+ON');
check(
    'search url page 3 sorted',
    searchUrl('plumber', 'Toronto, ON', 3, 'rating'),
    'https://www.yellowpages.ca/search/si/3/plumber/Toronto%2C+ON?sortby=rat',
);
check('where keeps city + province', normalizeWhere('  Toronto,  ON '), 'Toronto, ON');
check('where drops country suffix', normalizeWhere('Vancouver, BC, Canada'), 'Vancouver, BC');
check('listing url from id', listingUrlFor('101902936'), 'https://www.yellowpages.ca/bus/101902936.html');
check('id from listing url', extractListingId('https://www.yellowpages.ca/bus/Ontario/North-York/Drain-King-Plumbers/101902936.html'), '101902936');
check('id from bare id', extractListingId('101902936'), '101902936');
check('id rejected for text', extractListingId('not-an-id'), null);
check('toListingUrl rejects other sites', toListingUrl('https://example.com/bus/x/123.html'), null);
check('toListingUrl accepts directory link', toListingUrl('https://www.yellowpages.ca/bus/ON/Toronto/Acme/123456.html'), 'https://www.yellowpages.ca/bus/ON/Toronto/Acme/123456.html');
check('isYellowPagesUrl true', isYellowPagesUrl('https://www.yellowpages.ca/bus/1.html'), true);
check('isYellowPagesUrl false', isYellowPagesUrl('https://yellowpages.ca.evil.com/'), false);
check('classify business link', classifyListingUrl('https://www.yellowpages.ca/bus/ON/Toronto/Acme/123456.html'), 'business');
check('classify search link', classifyListingUrl('https://www.yellowpages.ca/search/si/1/plumber/Toronto+ON'), 'search');
check('classify unrelated link', classifyListingUrl('https://www.yellowpages.ca/about'), null);
check(
    'redirect target decoded',
    resolveRedirectTarget('/gourl/abc?redirect=http%3A%2F%2Fwww.drainkingplumbers.ca%2F'),
    'http://www.drainkingplumbers.ca/',
);
check('social platform facebook', socialPlatformFor('https://www.facebook.com/acme/'), 'facebook');
check('social platform x', socialPlatformFor('https://x.com/acme'), 'twitter');
check('social platform plain site', socialPlatformFor('https://acme.ca/'), null);

// ── input normalization ─────────────────────────────────────────────────────
const normalized = normalizeInput({
    enableSearch: true,
    searchTasks: [{ what: 'Dentist', where: 'Calgary, AB', maxResults: 7 }],
    maxItems: 25,
});
check('normalized task count', normalized.searchTasks.length, 1);
check('normalized task term', normalized.searchTasks[0].what, 'Dentist');
check('normalized task location', normalized.searchTasks[0].where, 'Calgary, AB');
check('normalized per-task cap', normalized.searchTasks[0].maxResults, 7);
check('normalized task label', normalized.searchTasks[0].label, 'Dentist | Calgary, AB');
check('lead details default on', normalized.enableLeadDetails, true);
check('reviews default off', normalized.enableReviews, false);
check('listing details default off', normalized.enableListingDetails, false);
check('demo task when input is empty', normalizeInput({}).searchTasks.length, 1);
check('empty input demo term', normalizeInput({}).searchTasks[0].what, 'plumber');
check('empty input demo location', normalizeInput({}).searchTasks[0].where, 'Toronto, ON');
check('concurrency clamped high', normalizeInput({ concurrency: 99 }).concurrency, 8);
check('concurrency clamped low', normalizeInput({ concurrency: 0 }).concurrency, 1);
check('sort defaults to relevance', normalizeInput({}).searchSort, 'relevance');
check('sort accepted when valid', normalizeInput({ searchSort: 'reviews' }).searchSort, 'reviews');
check('sort falls back when unknown', normalizeInput({ searchSort: 'nope' as never }).searchSort, 'relevance');

// ── result page parsing ─────────────────────────────────────────────────────
const searchHtml = `
<html><body>
<h1><span class="resultCount">(1,774 Result(s))</span></h1>
<script type="application/ld+json">${JSON.stringify({
    '@context': 'https://schema.org',
    '@graph': [
        {
            '@type': 'ItemList',
            itemListElement: [
                {
                    '@type': 'ListItem',
                    position: 1,
                    item: {
                        name: 'Drain King Plumbers',
                        url: 'https://www.yellowpages.ca/bus/Ontario/North-York/Drain-King-Plumbers/101902936.html',
                        geo: { '@type': 'GeoCoordinates', latitude: 43.7550621, longitude: -79.4822464 },
                    },
                },
            ],
        },
    ],
})}</script>
<div class="listing listing--bottomcta placement">
  <h3 class="listing__name"><a class="listing__name--link" href="/bus/Ontario/North-York/Drain-King-Plumbers/101902936.html?what=plumber&amp;where=Toronto+ON">Drain King Plumbers</a></h3>
  <span class="listing__placement">Ad</span>
  <div class="listing__address"><span itemprop="streetAddress">100 Saint Regis Crescent</span>,
    <span itemprop="addressLocality">North York</span>,
    <span itemprop="addressRegion">ON</span>
    <span itemprop="postalCode">M3J 1Y8</span></div>
  <div class="listing__headings"><a href="/search/si/1/Plumbers+%26+Plumbing+Contractors/Toronto+ON">Plumbers &amp; Plumbing Contractors</a></div>
  <div class="listing__captext">Drain Cleaning, Sewer Cleaning</div>
  <div class="listing__details__teaser">24/7 plumbing and drain company.</div>
  <img class="jsMerchantLogo" src="https://ssmscdn.yp.ca/image/resize/abc/yp-serp-thumbnail/1.jpg"/>
  <span class="ypStars" data-rating="rating5"></span>
  <a class="listing__ratings__count" title="8 ratings for Drain King Plumbers">(8)</a>
  <a href="/gourl/f1f2a4a4?redirect=http%3A%2F%2Fwww.drainkingplumbers.ca%2F">Website</a>
  <a class="jsMlrMenu" data-phone="647-362-2109">Phone Number</a>
  <span class="merchant__status-text">Open 24 hours</span>
</div>
<div class="listing listing--bottomcta">
  <h3 class="listing__name"><a class="listing__name--link" href="/bus/ON/Toronto/Acme-Plumbing/1126404.html">Acme Plumbing</a></h3>
  <span class="ypStars" aria-label="rating 4"></span>
  <a class="listing__ratings__count" title="1 rating for Acme Plumbing">(1)</a>
</div>
<a class="pageButton" href="/search/si/2/plumber/Toronto+ON">Next</a>
</body></html>`;

const parsedSearch = parseSearchPage(searchHtml);
check('search card count', parsedSearch.businesses.length, 2);
check('search total available', parsedSearch.totalAvailable, 1774);
check('search has next page', parsedSearch.hasNextPage, true);
check('card name', parsedSearch.businesses[0].name, 'Drain King Plumbers');
check('card id', parsedSearch.businesses[0].listingId, '101902936');
check('card phone', parsedSearch.businesses[0].phone, '647-362-2109');
check('card website', parsedSearch.businesses[0].website, 'http://www.drainkingplumbers.ca/');
check('card rating', parsedSearch.businesses[0].rating, 5);
check('card review count', parsedSearch.businesses[0].reviewCount, 8);
check('card city', parsedSearch.businesses[0].city, 'North York');
check('card postal code', parsedSearch.businesses[0].postalCode, 'M3J 1Y8');
check('card categories', parsedSearch.businesses[0].categories, ['Plumbers & Plumbing Contractors']);
check('card services split', parsedSearch.businesses[0].services, ['Drain Cleaning', 'Sewer Cleaning']);
check('card sponsored flag', parsedSearch.businesses[0].sponsored, true);
check('card geo from metadata', parsedSearch.businesses[0].geo, { lat: 43.7550621, lng: -79.4822464 });
check('organic card not sponsored', parsedSearch.businesses[1].sponsored, false);
check('singular review title parsed', parsedSearch.businesses[1].reviewCount, 1);
check('rating from aria label', parsedSearch.businesses[1].rating, 4);

const noNext = parseSearchPage('<html><body><div class="listing"><a class="listing__name--link" href="/bus/1.html">X</a></div></body></html>');
check('no next page detected', noNext.hasNextPage, false);
check('total available null when absent', noNext.totalAvailable, null);

// ── business page parsing ──────────────────────────────────────────────────
const businessHtml = `
<html><head>
<meta name="description" content="Acme Plumbing - Toronto - phone number, website, address &amp; opening hours - ON - Plumbers &amp; Plumbing Contractors." />
<meta property="og:image" content="https://ssmscdn.yp.ca/banner/merchant/2/123/en/acme.jpg" />
<script type="application/ld+json">${JSON.stringify({
    '@context': 'https://schema.org',
    '@graph': [
        {
            telephone: '+14165550123',
            geo: { '@type': 'GeoCoordinates', latitude: 43.7, longitude: -79.4 },
            hasOfferCatalog: { name: 'Services Offered', itemListElement: [{ name: 'Drain Cleaning', '@type': 'Service' }] },
            openingHoursSpecification: [
                { '@type': 'OpeningHoursSpecification', dayOfWeek: ['Monday'], opens: '09:00', closes: '17:00' },
                { '@type': 'OpeningHoursSpecification', dayOfWeek: ['Tuesday'], opens: '09:00', closes: '17:00' },
            ],
            name: 'Acme Plumbing',
        },
    ],
})}</script>
</head><body>
<h1>Acme Plumbing</h1>
<span itemprop="streetAddress">100 Saint Regis Crescent</span>
<span itemprop="addressLocality">North York</span>
<span itemprop="addressRegion">ON</span>
<span itemprop="postalCode">M3J 1Y8</span>
<meta itemprop="ratingValue" content="4.5" />
<meta itemprop="ratingCount" content="12" />
<span class="jsReviewCountRefreshed">12 ratings &amp; 9 reviews</span>
<ul class="mlr mlr--merchant">
  <li class="mlr__item mlr__item--phone"><ul class="mlr__submenu"><li><span class="mlr__sub-text">416-555-0123</span></li></ul></li>
  <li class="mlr__item mlr__item--website"><a href="/gourl/abc?redirect=https%3A%2F%2Facme.ca%2F">acme.ca</a></li>
  <li class="mlr__item"><a title="Facebook" href="/gourl/def?redirect=https%3A%2F%2Fwww.facebook.com%2Facme">Facebook</a></li>
</ul>
<div class="module--openhours"><table>
  <tr><th>Monday</th><td><time>9:00 am - 5:00 pm</time></td></tr>
  <tr><th>Tuesday</th><td><time>9:00 am - 5:00 pm</time></td></tr>
  <tr><th>Sunday</th><td><time>Closed</time></td></tr>
</table></div>
<div class="merchant__useful_section"><h2>Methods of Payment:</h2>
  <ul class="payment_method_list">
    <li class="item visa" title="Visa"></li>
    <li class="item cash" title="Cash"></li>
  </ul>
</div>
<div class="business__details jsParentContainer"><h2 class="module__title">Languages Spoken</h2><ul><li>English<span class="comma">,</span></li><li>French</li></ul></div>
<div class="business__details jsParentContainer"><h2 class="module__title">Specialties</h2><ul><li>Residential</li></ul></div>
<div class="business__details--inline"><h3 class="module__title">Categories</h3>
  <ul>
    <li><a title="Plumbers &amp; Plumbing Contractors" href="/business/01030400.html">Plumbers &amp; Plumbing Contractors</a></li>
    <li><a title="Plumbers &amp; Plumbing Contractors in ON" href="/business/ON/01030400.html">Plumbers &amp; Plumbing Contractors in ON</a></li>
  </ul>
</div>
<div class="reviews-content reviewList jsReviewsList">
  <div class="reviewPages jsNbResults reviewPage_1" data-page="1" data-nb-results="9">
    <div class="review-wrap oneReview jsReviewItemBlock" data-reviewid="111">
      <div class="review-content_rating"><meta itemprop="ratingValue" content="5" /></div>
      <span class="review-user_name">By <span itemprop="author">Nomi Khan</span></span>
      <span class="review-user_date" itemprop="datePublished">March 13, 2026</span>
      <p class="review-content_text" itemprop="reviewBody">Great, fast work.</p>
    </div>
  </div>
</div>
</body></html>`;

const profile = parseBusinessPage(businessHtml, 'https://www.yellowpages.ca/bus/ON/Toronto/Acme/123.html');
check('profile name', profile.name, 'Acme Plumbing');
check('profile id', profile.listingId, '123');
check('profile phone from contact block', profile.phone, '416-555-0123');
check('profile website', profile.website, 'https://acme.ca/');
check('profile facebook', profile.socials.facebook, 'https://www.facebook.com/acme');
check('profile rating', profile.rating, 4.5);
check('profile review count', profile.reviewCount, 12);
check('profile geo', profile.geo, { lat: 43.7, lng: -79.4 });
check('profile services from metadata', profile.services, ['Drain Cleaning']);
check('profile languages', profile.languages, ['English', 'French']);
check('profile specialties', profile.specialties, ['Residential']);
check('profile categories excludes place variants', profile.categories, ['Plumbers & Plumbing Contractors']);
check('profile payment methods', profile.paymentAccepted, ['Visa', 'Cash']);
check('profile hours grouped', profile.openingHours, [
    { days: ['Monday', 'Tuesday'], opens: '9:00 am', closes: '5:00 pm' },
    { days: ['Sunday'], opens: null, closes: null },
]);
check('profile reviews captured', profile.reviews.length, 1);
check('profile review author', profile.reviews[0].author, 'Nomi Khan');
check('profile review rating', profile.reviews[0].rating, 5);

// ── mapping ────────────────────────────────────────────────────────────────
const row = buildSearchRecord(parsedSearch.businesses[0], normalized.searchTasks[0], 1, 1774);
check('row feature type', row.featureType, 'search');
check('row joined location', row.location, '100 Saint Regis Crescent, North York, ON, M3J 1Y8');
check('row has website flag', row.hasWebsite, true);
check('row search traceability', row.searchTaskLabel, 'Dentist | Calgary, AB');
check('row details not fetched yet', row.detailsFetched, false);

applyProfile(row, profile);
check('enrich keeps the card phone list', row.phones, ['647-362-2109', '416-555-0123']);
check('enrich sets fetched flag', row.detailsFetched, true);
check('enrich keeps the search context', row.searchWhat, 'Dentist');

const noWebsite = emptyBusinessFields();
applyWebsiteContacts(noWebsite, { emails: ['office@acme.ca'], phones: ['+14165550123'], socials: { facebook: 'https://facebook.com/acme' } });
check('website contacts add email', noWebsite.emails, ['office@acme.ca']);
check('website contacts add phone', noWebsite.phone, '+14165550123');
check('website contacts add social', noWebsite.socials.facebook, 'https://facebook.com/acme');
check('website contacts flag lead details', noWebsite.leadDetails, true);

// ── website contact helpers ────────────────────────────────────────────────
check('emails from mailto', extractEmailsFromHtml('<a href="mailto:office@acme.ca">Mail</a>'), ['office@acme.ca']);
check('junk email dropped', extractEmailsFromHtml('<a href="mailto:noreply@acme.ca">x</a>'), []);
check('platform email dropped', extractEmailsFromHtml('write to help@yellowpages.ca'), []);
check('phone normalized', extractPhonesFromHtml('<a href="tel:+1 (416) 555-0123">Call</a>'), ['+14165550123']);
check('phone in text normalized', extractPhonesFromHtml('Call 416-555-0123 today'), ['+14165550123']);
check('invalid phone dropped', extractPhonesFromHtml('Call 555-0123'), []);
const contacts = extractContactsFromHtml('<a href="mailto:hi@acme.ca">m</a><a href="https://www.instagram.com/acme/">ig</a>');
check('contacts email', contacts.emails, ['hi@acme.ca']);
check('contacts social', contacts.socials.instagram, 'https://www.instagram.com/acme/');

// ── free-tier gate (local: no platform env vars ⇒ no caps) ─────────────────
delete process.env.APIFY_USER_IS_PAYING;
delete process.env.APIFY_USER_PRICING_TIER;
const local = applyFreeTier(500);
check('local run is not gated', local.detected, false);
check('local run keeps its cap', local.effectiveMaxItems, 500);

process.env.APIFY_USER_IS_PAYING = 'false';
process.env.APIFY_USER_PRICING_TIER = 'FREE';
delete process.env.FREE_TIER_MODE;
const free = applyFreeTier(500);
check('free run is detected', free.detected, true);
check('free run is capped', free.limited, true);
check('free run cap value', free.effectiveMaxItems, 2);
check('free run is not blocked in limit mode', free.blocked, false);

process.env.FREE_TIER_MODE = 'block';
const blocked = applyFreeTier(500);
check('free run blocked in block mode', blocked.blocked, true);
check('blocked run exports nothing', blocked.effectiveMaxItems, 0);
delete process.env.FREE_TIER_MODE;

process.env.APIFY_USER_IS_PAYING = 'true';
const paying = applyFreeTier(500);
check('paying run is not capped', paying.limited, false);
check('paying run is detected', paying.isPaying, true);
check('paying run keeps its cap', paying.effectiveMaxItems, 500);
delete process.env.APIFY_USER_IS_PAYING;
delete process.env.APIFY_USER_PRICING_TIER;

console.log(failures === 0 ? '\nAll smoke checks passed.' : `\n${failures} smoke check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
