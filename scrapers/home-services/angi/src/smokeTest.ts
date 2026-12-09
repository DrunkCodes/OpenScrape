/**
 * Offline smoke test — no network. Exercises input validation, trade
 * resolution, and the page readers against small fixtures.
 * Run: npm run test:smoke
 */
import { normalizeInput } from './normalizeInput.js';
import { validateInput } from './runner.js';
import { parseCategoryIndex, parseProfilePage, parseReviewsPage, parseTradePage } from './utils/mapping.js';
import { parseLocation, tradePageUrl, extractProId, isProfileUrl } from './utils/slugs.js';
import { applyFreeTier, paywallOutput } from './utils/paywall.js';

let failures = 0;

function check(label: string, condition: boolean, detail = ''): void {
    if (condition) {
        console.log(`  ok  ${label}`);
    } else {
        failures += 1;
        console.error(`FAIL  ${label}${detail ? ` — ${detail}` : ''}`);
    }
}

console.log('location parsing');
const austin = parseLocation('Austin, TX');
check('reads "Austin, TX"', austin?.citySlug === 'austin' && austin?.stateAbbr === 'tx');
check('reads "new-york ny"', parseLocation('new-york ny')?.citySlug === 'new-york');
check('reads "Saint Louis, Missouri"', parseLocation('Saint Louis, Missouri')?.stateAbbr === 'mo');
check('rejects a bare city', parseLocation('Austin') === null);
check(
    'builds a trade + city link',
    tradePageUrl({ citySlug: 'austin', stateAbbr: 'tx', display: 'Austin, TX' }, 'roofing', 2).endsWith(
        '/companylist/us/tx/austin/roofing.htm?page=2',
    ),
);
check('reads a business id', extractProId('https://www.angi.com/companylist/us/tx/austin/x-reviews-42.htm') === '42');
check('recognises a business link', isProfileUrl('https://www.angi.com/companylist/us/tx/austin/x-reviews-42.htm'));

console.log('trade index reader');
const catalogue = parseCategoryIndex(`
  <a href="/nearme/plumbing/">Plumbing</a>
  <a href="/nearme/hvac/">HVAC</a>
  <a href="/nearme/roofing/">Roofing</a>
  <a href="/nearme/">All</a>
`);
check('reads published trades', catalogue.length === 3, `got ${catalogue.length}`);
check('keeps the human label', catalogue[0]?.label === 'Plumbing');

console.log('result page reader');
const listingHtml = `
<article class="FlexBusinessProfileCard_card__x">
  <a data-snowplow-component-key="Pro Card" href="/companylist/us/tx/austin/quick-roofing-reviews-10944876.htm"
     aria-label="Quick Roofing profile (opens in new tab)" data-snowplow-component-text="Quick Roofing">
    <div class="FlexBusinessProfileCard_businessOverview__a">
      <div class="FlexBusinessProfileCard_businessName__b">Quick Roofing</div>
      <div aria-label="Rating: 4.8 out of 5 stars"></div>
      <span class="RatingsLockup_ratingNumber__c">4.8</span>
      <span class="RatingsLockup_reviewCount__d"><div class="Ratings_reviewsText__e">132</div></span>
      <div class="ServicesOffered_container__f">
        <span class="ServicesOffered_service__g">Asphalt Shingle Roofing - Repair</span>
        <span class="ServicesOffered_service__h">Metal Roofing - Install or Replace</span>
      </div>
      <p class="Availability_servingArea__i">Serving Austin, TX and surrounding areas</p>
    </div>
  </a>
  <div class="FlexBusinessProfileCard_bottomZone__j">
    <div data-testid="safety-attribute-Angi approved"><p>Approved</p></div>
    <div data-testid="amenity-in business since"><p>In business since <span>2011</span></p></div>
    <div data-testid="amenity-free estimates"><p>Free estimates</p></div>
    <div class="ResponseAttributes_attribute__k">
      <span class="ResponseAttributes_label__l">Response time</span>
      <span class="ResponseAttributes_valueDefault__m">2 hrs</span>
    </div>
    <div class="ResponseAttributes_attribute__n">
      <span class="ResponseAttributes_label__o">Recommended by</span>
      <span class="ResponseAttributes_valueGreen__p">95%</span>
    </div>
    <blockquote class="ShowMore_comment__q">"Great work, on time and tidy."</blockquote>
  </div>
</article>`;

const pros = parseTradePage(listingHtml, { category: 'roofing', categoryLabel: 'Roofing', location: 'Austin, TX' });
check('finds one business', pros.length === 1, `got ${pros.length}`);
check('reads the name', pros[0]?.name === 'Quick Roofing', pros[0]?.name);
check('reads the rating', pros[0]?.rating === 4.8, String(pros[0]?.rating));
check('reads the review count', pros[0]?.reviewCount === 132, String(pros[0]?.reviewCount));
check('reads services', pros[0]?.services.length === 2);
check('reads the badge', pros[0]?.badges.includes('Approved'));
check('reads the founding year', pros[0]?.inBusinessSince === 2011);
check('reads the serving area', pros[0]?.areaServed === 'Austin, TX');
check('reads the response time', pros[0]?.responseTime === '2 hrs');
check('reads the recommendation', pros[0]?.homeownerRecommendation === 95);
check('reads the snippet', (pros[0]?.reviewSnippet || '').startsWith('Great work'));
check('row starts un-enriched', pros[0]?.detailsFetched === false && pros[0]?.leadDetails === false);

console.log('profile reader');
const profile = parseProfilePage(`
  <h1>Quick Roofing</h1>
  <div data-testid="reviewBreakdown">Reviews 4.7 (88 reviews) 5 star: 90% of reviews 4 star: 10% of reviews</div>
  <div data-testid="about-us-component"><p>Family owned roofing company.</p></div>
  <div data-testid="amenities-component"><div>Emergency ServicesYes</div><div>Free EstimatesYes</div></div>
  <div data-testid="contact-information-component">
    <address>129 Silkstone Street, Hutto, TX 78634</address>
    <a href="https://quickroofing.example/?utm_source=angi">quickroofing.example</a>
  </div>
`);
check('reads the profile name', profile.name === 'Quick Roofing', String(profile.name));
check('reads the profile rating', profile.rating === 4.7, String(profile.rating));
check('reads the review breakdown', profile.reviewBreakdown.length === 2);
check('reads the description', profile.description === 'Family owned roofing company.');
check('reads the street', profile.street === '129 Silkstone Street', String(profile.street));
check('reads the city', profile.city === 'Hutto');
check('reads the state', profile.state === 'TX');
check('reads the postal code', profile.zipCode === '78634');
check('reads the website without tracking', profile.website === 'https://quickroofing.example/', String(profile.website));

console.log('review reader');
const reviews = parseReviewsPage(
    `<section data-testid="reviewsList">
      <p>Showing 1-25 of 45 reviews</p>
      <div class="flex">
        <article class="flex flex-col">
          <div class="flex flex-col gap-4">
            <div class="flex items-start"><span class="text-heading-xl-heavy">Jane D.</span><span class="ml-auto">March 2025</span></div>
            <div aria-label="5"></div>
          </div>
          <span class="self-start">Verified Review</span>
          <div class="flex items-center"><span></span><span>Yes, I recommend this pro</span></div>
          <div class="flex items-center"><span></span><span>$4,000</span></div>
          <div class="relative"><p>Replaced the roof in one day.</p></div>
          <div class="flex flex-col rounded-md">
            <span>Response from Quick Roofing</span>
            <div class="relative"><p>Thanks, Jane!</p></div>
          </div>
        </article>
      </div>
    </section>`,
    { proId: '42', proName: 'Quick Roofing', profileUrl: 'https://www.angi.com/companylist/us/tx/austin/x-reviews-42.htm' },
);
check('reads the review total', reviews.total === 45, String(reviews.total));
check('reads one review', reviews.items.length === 1, `got ${reviews.items.length}`);
check('reads the author', reviews.items[0]?.author === 'Jane D.', String(reviews.items[0]?.author));
check('reads the rating', reviews.items[0]?.rating === 5, String(reviews.items[0]?.rating));
check('reads the date', reviews.items[0]?.dateText === 'March 2025', String(reviews.items[0]?.dateText));
check('reads the body', reviews.items[0]?.body === 'Replaced the roof in one day.', String(reviews.items[0]?.body));
check('marks it verified', reviews.items[0]?.verified === true);
check('reads the recommendation', reviews.items[0]?.recommend === true);
check('reads the project cost', reviews.items[0]?.projectCost === '$4,000');
check('reads the pro reply', reviews.items[0]?.responseFromPro === 'Thanks, Jane!', String(reviews.items[0]?.responseFromPro));

console.log('input validation');
const empty = normalizeInput({ enableProSearch: true, searchTasks: [] });
let threw = false;
try {
    validateInput(empty);
} catch {
    threw = true;
}
check('rejects an enabled feature with no rows', threw);

const noRows = normalizeInput({ enableScrapeByUrl: true, scrapeUrls: [] });
threw = false;
try {
    validateInput(noRows);
} catch {
    threw = true;
}
check('rejects Scrape By URL with an empty list', threw);

const badWebhook = normalizeInput({
    enableProSearch: true,
    searchTasks: [{ category: 'roofing', location: 'Austin, TX' }],
    webhookUrl: 'not-a-url',
});
threw = false;
try {
    validateInput(badWebhook);
} catch {
    threw = true;
}
check('rejects an invalid webhook address', threw);

const demo = normalizeInput({});
check('defaults to a working demo task', demo.searchTasks.length === 1 && demo.enableProSearch);
check('defaults to a 10-business demo', demo.searchTasks[0]?.maxResults === 10);

console.log('free-tier gate');
const savedTier = process.env.APIFY_USER_IS_PAYING;
process.env.APIFY_USER_IS_PAYING = 'false';
process.env.APIFY_USER_PRICING_TIER = 'FREE';
const free = applyFreeTier(1000);
check('caps a free run at 2', free.limited && free.effectiveMaxItems === 2, String(free.effectiveMaxItems));
check('reports the paywall object', paywallOutput(free).isPaying === false && paywallOutput(free).limited === true);
process.env.APIFY_USER_IS_PAYING = 'true';
const paid = applyFreeTier(1000);
check('leaves a paying run uncapped', !paid.limited && paid.effectiveMaxItems === 1000);
if (savedTier === undefined) delete process.env.APIFY_USER_IS_PAYING;
else process.env.APIFY_USER_IS_PAYING = savedTier;
delete process.env.APIFY_USER_PRICING_TIER;

console.log(failures ? `\n${failures} check(s) failed.` : '\nAll checks passed.');
process.exit(failures ? 1 : 0);
