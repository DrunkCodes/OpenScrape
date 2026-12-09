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
check('rating words: five', ratingFromClassWords('result-rating five') === 5);
check('rating words: four half', ratingFromClassWords('result-rating four half') === 4.5);
check('rating words: zero', ratingFromClassWords('rating-stars zero') === 0);
check('rating words: none', ratingFromClassWords('rating-stars') === null);
check('locality split', JSON.stringify(splitLocality('New York, NY 10128')) === JSON.stringify({ city: 'New York', state: 'NY', postalCode: '10128' }));
check('phone canonical 10', canonicalPhone('212-744-1300') === '(212) 744-1300');
check('phone canonical 11', canonicalPhone('+1 212 744 1300') === '(212) 744-1300');
check('phone dedupe by number', JSON.stringify(normalizePhoneList(['+1 (212) 866-8868', '(212) 866-8868', '(347) 771-9971'], '(347) 771-9971')) === JSON.stringify(['(212) 866-8868']));

/* ── Search results (live Superpages markup shape) ──────────── */
const searchFixture = `
<div class="search-results organic">
  <div class="result" id="lid-460765127" data-ypid="460765127" data-loc='{"lat":40.77761,"lng":-73.948616,"type":"organic"}'>
    <div class="srp-listing"><div class="v-card"><div class="info"><div class="section-wrapper">
      <h2 class="n">1. <a class="business-name" href="/new-york-ny/bpp/fred-smith-plumbing-heating-460765127"><span>Fred Smith Plumbing &amp; Heating</span></a></h2>
      <div class="info-section info-secondary"><div class="contact-info"><a class="phones phone primary" href="tel:212-744-1300"><span class="call-number">212-744-1300</span><span class="call-now">Call Now</span></a><a class="weblink-button" href="https://www.prestonkraus.com">Visit Website</a></div></div>
      <div class="info-section info-primary"><div class="categories"><a href="/new-york-ny/plumbers">Plumbers</a><a href="/new-york-ny/drainage-contractors">Drainage Contractors</a><a href="/new-york-ny/plumbers">Plumbers</a></div>
      <p class="adr"><span class="street-address">1674 1st Ave, New York, NY 10128 </span></p>
      <div class="ratings"><a class="rating" href="/new-york-ny/bpp/fred-smith-plumbing-heating-460765127#yp-rating"><div class="result-rating five  "><span class="count">5.0</span></div></a></div>
      <div class="snippet"><p class="body"><span>From Business: Emergency plumbing in Manhattan.</span></p></div>
      <div class="badges"><div class="years-in-business"><div class="count">112 Years</div><div class="label">in Business</div></div></div>
      <div class="open-status closed">CLOSED NOW:<span>9:00 am - 5:00 pm</span></div>
      </div></div></div></div>
  </div>
</div>
<div class="search-results center-afs">
  <div class="result flash-asf"><div class="srp-listing paid-listing"><div class="v-card"><div class="info"><div class="section-wrapper">
    <h2 class="n"><a class="business-name" href="https://www.superpages.com/nationwide/bpp/best-home-savings-580143680/?from=adsys1">Best Home Savings</a></h2>
    <div class="contact-info"><a class="phone phones primary" href="tel:855-566-6978"><span class="call-number">855-566-6978</span><span class="call-now">Call Now</span></a></div>
    <div class="categories"><a href="/plumbers">Plumbers</a></div>
  </div></div></div></div></div>
</div>
`;

const search = parseSearchResults(searchFixture);
check('search: organic only', search.businesses.length === 1, search.businesses.length);
check('search: sponsored excluded', search.businesses[0]?.sponsored === false);
check('search: name', search.businesses[0]?.businessName === 'Fred Smith Plumbing & Heating');
check('search: url is bpp', search.businesses[0]?.url === 'https://www.superpages.com/new-york-ny/bpp/fred-smith-plumbing-heating-460765127');
check('search: business id', search.businesses[0]?.businessId === '460765127');
check('search: dedup categories', JSON.stringify(search.businesses[0]?.categories) === JSON.stringify(['Plumbers', 'Drainage Contractors']));
check('search: rating', search.businesses[0]?.rating === 5);
check('search: card value is not a review count', search.businesses[0]?.reviewCount === null);
check('search: phone without call suffix', search.businesses[0]?.phone === '212-744-1300', search.businesses[0]?.phone);
check('search: street split from full line', search.businesses[0]?.streetAddress === '1674 1st Ave', search.businesses[0]?.streetAddress);
check('search: city/state/zip', search.businesses[0]?.city === 'New York' && search.businesses[0]?.state === 'NY' && search.businesses[0]?.postalCode === '10128');
check('search: website from weblink button', search.businesses[0]?.website === 'https://www.prestonkraus.com');
check('search: years without strong tag', search.businesses[0]?.yearsInBusiness === 112);
check('search: description prefix stripped', search.businesses[0]?.description === 'Emergency plumbing in Manhattan.');
check('search: card coordinates', search.businesses[0]?.latitude === 40.77761 && search.businesses[0]?.longitude === -73.948616);

const sponsored = parseSearchResults(searchFixture, { includeSponsored: true });
check('search: sponsored included when asked', sponsored.businesses.length === 2);
check('search: sponsored flagged + id from slug', sponsored.businesses[1]?.sponsored === true && sponsored.businesses[1]?.businessId === '580143680', JSON.stringify(sponsored.businesses[1]?.businessId));

/* ── Detail page (live Superpages markup shape) ─────────────── */
const detailFixture = `
<html><head>
<link rel="canonical" href="https://www.superpages.com/new-york-ny/bpp/handyman-at-your-service-465119325" />
<script type="application/ld+json">{"@context":"http://schema.org","@type":"http://schema.org/LocalBusiness","name":"Handyman at Your Service","address":{"@type":"PostalAddress","addressCountry":"US","streetAddress":"641 Amsterdam Ave","addressLocality":"New York","addressRegion":"NY","postalCode":"10025"},"geo":{"@type":"GeoCoordinates","latitude":40.7831,"longitude":-73.9712},"telephone":"347-771-9971","url":"https://www.handymanatyourservice.com","openingHours":["Mo-Su 09:00-17:00"],"aggregateRating":{"@type":"AggregateRating","ratingValue":5,"reviewCount":9},"review":[{"@type":"Review","author":{"@type":"Person","name":"Dana R."},"reviewBody":"Excellent and prompt service.","reviewRating":{"@type":"Rating","ratingValue":5},"datePublished":"2024-03-02"}]}</script>
</head><body>
<article id="main-article"><article class="business-card"><h1>What&apos;sNearbyTM</h1><h1 class="business-name">Handyman at Your Service</h1>
<h2 class="address">641 Amsterdam Ave <span>New York, NY 10025</span></h2>
<div class="details-contact"><dt class="phones">Phone:</dt><dd class="all-phones"><p class="primary-phone">Main - 347-771-9971</p><p><span>2128668868 - </span><span>212-866-8868</span></p></dd><dt>Email:</dt><dd><p><a class="email-business" href="/cdn-cgi/l/email-protection#3a53545c557a5c485f5e4957534e524a564f575853545d14595557">Email</a></p></dd></div>
<dl><dt class="categories">Categories</dt><dd><span><a href="/new-york-ny/handyman-services">Handyman Services</a>, </span><span><a href="/new-york-ny/electricians">Electricians</a></span></dd></dl>
<p class="general-info">Serving New York City since 2009 with handyman professionals.</p>
<div class="biz-hours"><dt class="open-hours">Hours<span class="status-text closed now">CLOSED NOW</span></dt><dd><div class="open-details regular-hours"><table><tbody><tr><th class="day-label">Mon - Sun</th><td class="day-hours"><time>9:00 am - 5:00 pm</time></td></tr></tbody></table></div></dd></div>
<div class="years-in-business"><div class="count">17 Years</div><div class="label">in Business</div></div>
<div id="yp-reviews-container"><div class="rating-summary has-average-rating"><div class="rating-counter">5</div><div class="rating-stars five"></div><div class="total-reviews">9 Reviews</div></div></div>
</article></article>
</body></html>
`;

const detail = parseBusinessDetail(detailFixture, 'https://www.superpages.com/new-york-ny/bpp/handyman-at-your-service-465119325?lid=465119325');
check('detail: name skips page furniture heading', detail.businessName === 'Handyman at Your Service', detail.businessName);
check('detail: phone label stripped', detail.phone === '347-771-9971', detail.phone);
check('detail: extra phone split', JSON.stringify(detail.extraPhones) === JSON.stringify(['2128668868', '212-866-8868']), JSON.stringify(detail.extraPhones));
check('detail: address heading split', detail.streetAddress === '641 Amsterdam Ave' && detail.city === 'New York' && detail.state === 'NY' && detail.postalCode === '10025', `${detail.streetAddress}|${detail.city}`);
check('detail: coordinates', detail.latitude === 40.7831 && detail.longitude === -73.9712);
check('detail: rating + count', detail.rating === 5 && detail.reviewCount === 9);
check('detail: categories from profile list', JSON.stringify(detail.categories) === JSON.stringify(['Handyman Services', 'Electricians']), JSON.stringify(detail.categories));
check('detail: general-info description', detail.description === 'Serving New York City since 2009 with handyman professionals.');
check('detail: years', detail.yearsInBusiness === 17);
check('detail: hours table', JSON.stringify(detail.hours) === JSON.stringify({ 'Mon - Sun': '9:00 am - 5:00 pm' }));
check('detail: protected email decoded', JSON.stringify(detail.emails) === JSON.stringify(['info@fredsmithplumbing.com']), JSON.stringify(detail.emails));
check('detail: website', detail.website === 'https://www.handymanatyourservice.com');
check('detail: business id from lid param', detail.businessId === '465119325');

const reviewPage = parseReviewPage(detailFixture);
check('reviews: profile set parsed', reviewPage.reviews.length === 1, reviewPage.reviews.length);
check('reviews: author', reviewPage.reviews[0]?.author === 'Dana R.');
check('reviews: rating', reviewPage.reviews[0]?.rating === 5);
check('reviews: date', reviewPage.reviews[0]?.date === '2024-03-02');
check('reviews: text', reviewPage.reviews[0]?.text === 'Excellent and prompt service.');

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
expectError('validate: foreign url', { enableBusinessSearch: false, enableScrapeByUrl: true, scrapeUrls: ['https://example.com/x'] }, 'Invalid Superpages URL');
expectError('validate: webhook', { enableBusinessSearch: true, searchTerms: ['plumber'], searchLocations: ['Austin, TX'], webhookUrl: 'nope' }, 'webhookUrl must be a valid');

console.log(failures === 0 ? '\nAll smoke checks passed.' : `\n${failures} smoke check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
