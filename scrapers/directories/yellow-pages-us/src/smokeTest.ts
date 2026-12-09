/**
 * Offline smoke test — validates parsing and validation without network access.
 * Run: npm run test:smoke
 */
import {
    splitLocality,
    ratingFromClassWords,
    canonicalPhone,
    normalizePhoneList,
    parseSearchResults,
    parseBusinessDetail,
    parseReviewPage,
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
check('rating words: five', ratingFromClassWords('rating-stars five') === 5);
check('rating words: four half', ratingFromClassWords('result-rating four half') === 4.5);
check('rating words: zero', ratingFromClassWords('rating-stars zero') === 0);
check('rating words: none', ratingFromClassWords('rating-stars') === null);
check('locality split', JSON.stringify(splitLocality('New York, NY 10001')) === JSON.stringify({ city: 'New York', state: 'NY', postalCode: '10001' }));
check('phone canonical 10', canonicalPhone('917-997-7507') === '(917) 997-7507');
check('phone canonical 11', canonicalPhone('+1 917 997 7507') === '(917) 997-7507');
check('phone dedupe by number', JSON.stringify(normalizePhoneList(['+1 (718) 783-4621', '(718) 783-4621', '(347) 395-4715'], '(347) 395-4715')) === JSON.stringify(['(718) 783-4621']));

/* ── Search results ─────────────────────────────────────────── */
const searchFixture = `
<div class="search-results organic">
  <div class="result" id="lid-574238364" data-ypid="574238364">
    <div class="info">
      <h2 class="n"><a class="business-name" href="/new-york-ny/mip/rr-plumbing-roto-rooter-574238364"><span>RR Plumbing Roto-Rooter</span></a></h2>
      <div class="categories"><a href="/a">Plumbers</a><a href="/b">Drain Cleaning</a><a href="/a">Plumbers</a></div>
      <div class="ratings"><div class="result-rating four half"></div><span class="count">(28)</span></div>
      <div class="links"><a class="track-visit-website" href="https://www.rotorooter.com/manhattan/">Website</a></div>
      <div class="snippet"><p class="body"><span>From Business: Emergency plumbing in NYC.</span></p></div>
      <div class="badges"><div class="years-in-business"><div class="count"><strong>91 Years</strong></div></div></div>
      <div class="open-status open">open 24 hours</div>
      <div class="phones phone primary">(917) 997-7507</div>
      <div class="adr"><div class="street-address">450 7th Ave</div><div class="locality">New York, NY 10001</div></div>
    </div>
  </div>
</div>
<div class="search-results center-ads">
  <div class="result" data-ypid="999"><a class="business-name" href="/x/mip/paid-ads-999"><span>Paid Placements Inc</span></a></div>
</div>
<div class="search-results-header">Showing 1-30 of 1496</div>
<a class="next" href="/search?page=2">Next</a>
`;

const search = parseSearchResults(searchFixture);
check('search: organic only', search.businesses.length === 1, search.businesses.length);
check('search: sponsored excluded', search.businesses[0]?.sponsored === false);
check('search: name', search.businesses[0]?.businessName === 'RR Plumbing Roto-Rooter');
check('search: dedup categories', JSON.stringify(search.businesses[0]?.categories) === JSON.stringify(['Plumbers', 'Drain Cleaning']));
check('search: rating', search.businesses[0]?.rating === 4.5);
check('search: review count', search.businesses[0]?.reviewCount === 28);
check('search: phone', search.businesses[0]?.phone === '(917) 997-7507');
check('search: city/state/zip', search.businesses[0]?.city === 'New York' && search.businesses[0]?.state === 'NY' && search.businesses[0]?.postalCode === '10001');
check('search: website', search.businesses[0]?.website === 'https://www.rotorooter.com/manhattan/');
check('search: years', search.businesses[0]?.yearsInBusiness === 91);
check('search: description prefix stripped', search.businesses[0]?.description === 'Emergency plumbing in NYC.');
check('search: total count', search.totalCount === 1496);
check('search: has more', search.hasMore === true);

const sponsored = parseSearchResults(searchFixture, { includeSponsored: true });
check('search: sponsored included when asked', sponsored.businesses.length === 2);

/* ── Detail page ────────────────────────────────────────────── */
const detailFixture = `
<html><head>
<script type="application/ld+json">{"@context":"https://schema.org","@type":["http://schema.org/LocalBusiness","LocalBusiness"],"name":"RR Plumbing Roto-Rooter","description":"Emergency plumbing and drain cleaning.","address":{"@type":"PostalAddress","addressCountry":"US","streetAddress":"450 7th Ave","addressLocality":"New York","addressRegion":"NY","postalCode":"10001"},"geo":{"@type":"GeoCoordinates","latitude":40.751377,"longitude":-73.990425},"telephone":"(917) 997-7507","url":"https://www.rotorooter.com/manhattan/","aggregateRating":{"@type":"AggregateRating","ratingValue":4.5,"reviewCount":28}}</script>
</head><body>
<div id="listing-card"><div class="mobile-claimed-category"><div id="claimed">Claimed</div><div class="categories"><a href="/a">Plumbers</a>, <a href="/b">Drain Cleaning</a></div></div>
<section class="ratings"><a class="yp-ratings"><div class="rating-stars four half"></div><span class="count">(28)</span></a></section>
<div class="additional-attributes"><div class="years-in-business"><div class="count"><strong>91 Years</strong></div></div></div></div>
<div class="extra-phones"><p><span>Phone: </span><span>(212) 687-1662</span></p></div>
<a class="website-link" href="https://www.rotorooter.com/manhattan/">Visit Website</a>
<section id="aside-hours"><div class="open-details"><span class="hour-category">Regular Hours</span><table><tr><th class="day-label">Mon - Sun:</th><td class="day-hours">Open 24 Hours</td></tr></table></div></section>
<div class="payment">visa, mastercard</div>
<div class="general-social-links"><a href="https://twitter.com/rotorooter">Twitter</a><a href="https://www.facebook.com/rotorooter">Facebook</a></div>
<div class="reviews-container">
  <article id="abc-123"><div class="entry"><div class="review-info"><div class="author">Marco T.</div><div class="review-dates"><p class="date-posted"><span>04/15/2024</span></p><span class="attribution">Provided by&nbsp;<a href="">DexKnows</a></span></div></div><div class="result-ratings overall"><div class="rating-indicator five"></div></div><div class="review-response"><p>Excellent and prompt service.</p></div><div class="review-actions"><a class="helpful-vote"><span>Helpful<span class="count">(3)</span></span></a></div></div></article>
</div>
</body></html>
`;

const detail = parseBusinessDetail(detailFixture, 'https://www.yellowpages.com/new-york-ny/mip/rr-plumbing-roto-rooter-574238364');
check('detail: name from json-ld', detail.businessName === 'RR Plumbing Roto-Rooter');
check('detail: phone', detail.phone === '(917) 997-7507');
check('detail: address', detail.streetAddress === '450 7th Ave' && detail.city === 'New York' && detail.state === 'NY' && detail.postalCode === '10001');
check('detail: coordinates', detail.latitude === 40.751377 && detail.longitude === -73.990425);
check('detail: rating', detail.rating === 4.5 && detail.reviewCount === 28);
check('detail: claimed', detail.claimed === true);
check('detail: extra phone', JSON.stringify(detail.extraPhones) === JSON.stringify(['(212) 687-1662']));
check('detail: hours', JSON.stringify(detail.hours) === JSON.stringify({ 'Mon - Sun': 'Open 24 Hours' }));
check('detail: payments', JSON.stringify(detail.payments) === JSON.stringify(['visa', 'mastercard']));
check('detail: social links', detail.socialLinks.twitter === 'https://twitter.com/rotorooter' && detail.socialLinks.facebook === 'https://www.facebook.com/rotorooter');
check('detail: business id from url', detail.businessId === '574238364');

const reviewPage = parseReviewPage(detailFixture);
check('reviews: one parsed', reviewPage.reviews.length === 1);
check('reviews: author', reviewPage.reviews[0]?.author === 'Marco T.');
check('reviews: rating', reviewPage.reviews[0]?.rating === 5);
check('reviews: date', reviewPage.reviews[0]?.date === '04/15/2024');
check('reviews: provider cleaned', reviewPage.reviews[0]?.provider === 'DexKnows');
check('reviews: helpful count', reviewPage.reviews[0]?.helpfulCount === 3);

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
expectError('validate: foreign url', { enableBusinessSearch: false, enableScrapeByUrl: true, scrapeUrls: ['https://example.com/x'] }, 'Invalid YellowPages URL');
expectError('validate: webhook', { enableBusinessSearch: true, searchTerms: ['plumber'], searchLocations: ['Austin, TX'], webhookUrl: 'nope' }, 'webhookUrl must be a valid');

console.log(failures === 0 ? '\nAll smoke checks passed.' : `\n${failures} smoke check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
