/**
 * Offline smoke test — parsing, keyword matching, gating and input defaults.
 * Run: npm run test:smoke
 *
 * No network is used: fixtures mirror the shapes the directory publishes.
 */
import assert from 'node:assert/strict';
import { normalizeInput } from './normalizeInput.js';
import { validateInput } from './runner.js';
import { pickCategory, pickCity } from './utils/chamberofcommerceClient.js';
import { decodeCfEmail, parseCards, parseCategorySuggestions, parseCitySuggestions, parseProfilePage } from './utils/parse.js';
import { applyFreeTier, getPaywall } from './utils/paywall.js';
import { directoryUrl, listingIdFromUrl, slugify } from './utils/slugs.js';
import { contactPagePaths } from './utils/websiteContact.js';

const CARD_FIXTURE = `<!DOCTYPE html><html><head>
<script type="application/ld+json">
{"@context":"https://schema.org","@type":"WebPage","mainEntity":{"@type":"ItemList","name":"Featured Chamber Of Commerce","itemListElement":[
 {"@type":"ListItem","item":{"@type":"LocalBusiness","name":"Los Angeles Area Chamber of Commerce","sameAs":"https://www.chamberofcommerce.com/business-directory/california/los-angeles/chamber-of-commerce/2002915560-los-angeles-area-chamber-of-commerce","address":{"@type":"PostalAddress","addressLocality":"Los Angeles","addressRegion":"CA","postalCode":"90017","streetAddress":"350 S Bixel St"},"telephone":"213-580-7500","priceRange":"$-$$$"}}]}}
</script></head><body>
<a href="/business-directory/california/los-angeles/chamber-of-commerce/2002915560-los-angeles-area-chamber-of-commerce" PlaceID="2002915560" class="card white-card verified_member">
  <div><span class="coc-star-small" style="width: 78.4px"></span><span>( 13 Reviews )</span></div>
  <h3 class="card-title">Los Angeles Area Chamber of Commerce</h3>
  <h4 class="fwr-bold">Chamber Of Commerce</h4>
  <address>350 S Bixel St Los Angeles, CA 90017</address>
</a>
<a href="/business-directory/california/los-angeles/pi/e/1/" PlaceID="2002915560" class="card">
  <h3 class="card-title">Los Angeles Area Chamber of Commerce</h3>
</a>
</body></html>`;

const PROFILE_FIXTURE = `<!DOCTYPE html><html><head>
<script type="application/ld+json">
{"@context":"https://schema.org","@type":"LocalBusiness","name":"Commerce Business Council Chamber of Commerce",
 "description":"A chamber serving local business.
 <br>
 <br>More at http://www.commercebusinesscouncil.org/","url":"http://www.commercebusinesscouncil.org/",
 "address":{"@type":"PostalAddress","addressLocality":"Los Angeles","addressRegion":"CA","postalCode":"90040","streetAddress":"7400 E Slauson Ave Suite 1W"},
 "geo":{"@type":"GeoCoordinates","latitude":"33.9767","longitude":"-118.133"},
 "aggregateRating":{"@type":"AggregateRating","ratingValue":4,"reviewCount":2},
 "email":"hello@commercebusinesscouncil.org",
 "review":[{"@type":"Review","reviewRating":{"@type":"Rating","ratingValue":"5"},"author":{"@type":"Person","name":"Richard Yohonn"},"reviewBody":"Amazing to work with !"}],
 "openingHoursSpecification":[{"@type":"OpeningHoursSpecification","dayOfWeek":["Wednesday"],"opens":"10:00:00","closes":"16:00:00"}]}
</script>
<script type="application/ld+json">
{"@context":"https://schema.org","@type":"BreadcrumbList","itemListElement":[
 {"@type":"ListItem","item":{"@type":"WebPage","name":"Home"}},
 {"@type":"ListItem","item":{"@type":"WebPage","name":"Business Directory"}},
 {"@type":"ListItem","item":{"@type":"WebPage","name":"California"}},
 {"@type":"ListItem","item":{"@type":"WebPage","name":"Los Angeles"}},
 {"@type":"ListItem","item":{"@type":"WebPage","name":"Chamber Of Commerce"}},
 {"@type":"ListItem","item":{"@type":"WebPage","name":"Commerce Business Council Chamber of Commerce"}}]}
</script>
<script type="application/ld+json">
{"@context":"https://schema.org","@type":"FAQPage","mainEntity":[
 {"@type":"Question","name":"What is the phone number for X?","acceptedAnswer":{"@type":"Answer","text":"The phone number for X is: 323-728-7222."}},
 {"@type":"Question","name":"How big is X?","acceptedAnswer":{"@type":"Answer","text":"X employs approximately 2-5 people."}},
 {"@type":"Question","name":"Is there a key contact at X?","acceptedAnswer":{"@type":"Answer","text":"You can contact Dayle Frisk at 323-728-7222."}}]}
</script></head><body>
<a href="tel:323-728-7222" selector-type="Phone">323-728-7222</a>
<a href="/cdn-cgi/l/email-protection" data-cfemail="b5dcd8d4c7dcdbd4d9d4dbd2f5d2d8d4dcd99bd6dad8">[email protected]</a>
<span selector-type="Facebook"><a href="https://www.facebook.com/profile.php?id=1">Facebook</a></span>
<div class="card"><h3><strong>Key Contacts</strong></h3><h5>Dayle Frisk</h5><h6>Executive Director</h6></div>
<div class="card"><h3><strong>Services</strong></h3><ul><li>Business Networking</li></ul></div>
<div class="review first-box"><h4>Richard Yohonn <sub class="ReviewSubtext"> on Google</sub></h4>
 <p class="card-text coc-rating"><span class="coc-star" style="width: 120px"></span></p>
 <time>Apr 3rd, 2021</time><p class="coc-quote"><span>Amazing to work with !</span></p></div>
</body></html>`;

const check = (name: string, fn: () => void): void => {
    try {
        fn();
        console.log(`  ok  ${name}`);
    } catch (error) {
        console.error(`  FAIL ${name}: ${(error as Error).message}`);
        process.exitCode = 1;
    }
};

console.log('decodeCfEmail');
check('decodes the obfuscated mailbox form', () => {
    const encoded = 'b5dcd8d4c7dcdbd4d9d4dbd2f5d2d8d4dcd99bd6dad8';
    assert.equal(decodeCfEmail(encoded), 'imarinalang@gmail.com');
    assert.equal(decodeCfEmail('not-hex'), null);
});

console.log('parseCards');
check('reads cards, joins structured fields, keys repeats by listing id', () => {
    const cards = parseCards(CARD_FIXTURE);
    assert.equal(cards.length, 1, 'a repeated anchor must not produce a second row');
    const card = cards[0]!;
    assert.equal(card.name, 'Los Angeles Area Chamber of Commerce');
    assert.equal(card.listingId, '2002915560');
    assert.equal(card.category, 'Chamber Of Commerce');
    assert.equal(card.phone, '(213) 580-7500');
    assert.equal(card.city, 'Los Angeles');
    assert.equal(card.state, 'CA');
    assert.equal(card.zipCode, '90017');
    assert.equal(card.rating, 4.9);
    assert.equal(card.reviewCount, 13);
    assert.equal(card.verified, true);
});

console.log('parseProfilePage');
check('reads the full business record', () => {
    const profile = parseProfilePage(
        PROFILE_FIXTURE,
        'https://www.chamberofcommerce.com/business-directory/california/los-angeles/chamber-of-commerce/2002110354-commerce-business-council-chamber-of-commerce',
    );
    assert.equal(profile.name, 'Commerce Business Council Chamber of Commerce');
    assert.equal(profile.listingId, '2002110354');
    assert.equal(profile.phone, '(323) 728-7222');
    assert.equal(profile.website, 'http://www.commercebusinesscouncil.org/');
    assert.equal(profile.email, 'hello@commercebusinesscouncil.org');
    assert.equal(profile.category, 'Chamber Of Commerce');
    assert.equal(profile.employees, '2-5');
    assert.equal(profile.employeesMin, 2);
    assert.equal(profile.employeesMax, 5);
    assert.equal(profile.contactName, 'Dayle Frisk');
    assert.equal(profile.contactTitle, 'Executive Director');
    assert.equal(profile.rating, 4);
    assert.equal(profile.reviewCount, 2);
    assert.deepEqual(profile.geo, { lat: 33.9767, lng: -118.133 });
    assert.match(profile.description ?? '', /chamber serving local business/);
    assert.deepEqual(profile.services, ['Business Networking']);
    assert.equal(profile.socials.facebook, 'https://www.facebook.com/profile.php?id=1');
    assert.equal(profile.hours.length, 1);
    assert.equal(profile.reviews.length, 1);
    assert.equal(profile.reviews[0]!.author, 'Richard Yohonn');
    assert.equal(profile.reviews[0]!.date, 'Apr 3rd, 2021');
    assert.equal(profile.reviews[0]!.rating, 5);
});

console.log('suggestions');
check('parses location and category suggestions', () => {
    const cities = parseCitySuggestions(
        '{"0":{"id":19248,"name":"Los Angeles, California","slug":"california\\/los-angeles","state":"California"},"result":{"result":[{"id":19248,"name":"Los Angeles, California","slug":"california\\/los-angeles"}]}}',
    );
    assert.equal(cities.length, 1);
    assert.equal(cities[0]!.slug, 'california/los-angeles');

    const categories = parseCategorySuggestions(
        '{"0":{"id":1411,"name":"Dentist","slug":"dentist","type":"category"},"1":{"type":"place","name":"Some Dentist"}}',
    );
    assert.deepEqual(categories, [{ id: '1411', slug: 'dentist', name: 'Dentist' }]);
});

console.log('matching');
check('picks the city the user typed', () => {
    const best = pickCity(
        [
            { id: '1', slug: 'california/los-angeles', name: 'Los Angeles, California' },
            { id: '2', slug: 'california/east-los-angeles', name: 'East Los Angeles, California' },
        ],
        'Los Angeles, CA',
    );
    assert.equal(best?.slug, 'california/los-angeles');
});

check('picks the deepest matching category', () => {
    const best = pickCategory(
        [
            { name: 'Contractors', url: '/business-directory/california/los-angeles/contractors', count: 10398 },
            { name: 'Plumber', url: '/business-directory/california/los-angeles/contractors/plumber', count: 812 },
        ],
        'plumber',
        ['Plumber'],
    );
    assert.equal(best?.name, 'Plumber');
    assert.equal(
        pickCategory(
            [
                { name: 'Contractors', url: '/business-directory/california/los-angeles/contractors', count: 10398 },
                { name: 'Plumbing & Water', url: '/business-directory/california/los-angeles/contractors/plumbing-water', count: 640 },
            ],
            'plumber',
            ['Plumber'],
        )?.name,
        'Plumbing & Water',
    );
    assert.equal(
        pickCategory(
            [{ name: 'Florists', url: '/business-directory/california/los-angeles/florists', count: 90 }],
            'quantum physics',
            [],
        ),
        null,
    );
});

console.log('urls');
check('builds and reads catalog addresses', () => {
    assert.equal(slugify('Chamber of Commerce & Trade'), 'chamber-of-commerce-and-trade');
    assert.equal(
        directoryUrl(['california/los-angeles', 'food-dining/restaurant']),
        'https://www.chamberofcommerce.com/business-directory/california/los-angeles/food-dining/restaurant/',
    );
    assert.equal(
        listingIdFromUrl('/business-directory/texas/austin/plumber/2034243321-conover-plumbing'),
        '2034243321',
    );
    assert.ok(contactPagePaths().includes('/contact'));
});

console.log('input defaults');
check('empty input still runs the demo task', () => {
    const input = normalizeInput({});
    assert.equal(input.enableSearch, true);
    assert.equal(input.enableLeadDetails, true);
    assert.equal(input.searchTasks.length, 1);
    assert.equal(input.searchTasks[0]!.keyword, 'chamber of commerce');
    assert.equal(input.searchTasks[0]!.location, 'Los Angeles, CA');
    assert.equal(input.searchTasks[0]!.maxResults, 10);
    assert.equal(input.maxItems, 10_000);
});

check('validates each enabled feature', () => {
    assert.throws(() => validateInput(normalizeInput({ enableSearch: false, enableLeadDetails: false })));
    assert.throws(() =>
        validateInput(normalizeInput({ enableSearch: false, enableListingDetails: true, enableLeadDetails: false })),
    );
    assert.throws(() =>
        validateInput(
            normalizeInput({
                enableSearch: false,
                enableLeadDetails: false,
                enableScrapeByUrl: true,
                scrapeUrls: ['https://example.org/some-page'],
            }),
        ),
    );
    // A directory URL is accepted.
    validateInput(
        normalizeInput({
            enableSearch: false,
            enableLeadDetails: false,
            enableScrapeByUrl: true,
            scrapeUrls: ['https://www.chamberofcommerce.com/business-directory/texas/austin/'],
        }),
    );
});

console.log('free-tier gating');
check('caps free users, opens up for paying users, blocks in block mode', () => {
    const restore = { paying: process.env.APIFY_USER_IS_PAYING, tier: process.env.APIFY_USER_PRICING_TIER, mode: process.env.FREE_TIER_MODE };
    try {
        delete process.env.APIFY_USER_IS_PAYING;
        delete process.env.APIFY_USER_PRICING_TIER;
        assert.equal(getPaywall().detected, false, 'local runs are not gated');
        assert.equal(applyFreeTier(100).limited, false);

        process.env.APIFY_USER_IS_PAYING = 'false';
        process.env.APIFY_USER_PRICING_TIER = 'FREE';
        const free = applyFreeTier(100);
        assert.equal(free.limited, true);
        assert.equal(free.effectiveMaxItems, 2);

        process.env.APIFY_USER_IS_PAYING = 'true';
        process.env.APIFY_USER_PRICING_TIER = 'GOLD';
        assert.equal(applyFreeTier(100).isPaying, true);
        assert.equal(applyFreeTier(100).effectiveMaxItems, 100);

        process.env.APIFY_USER_IS_PAYING = 'false';
        process.env.FREE_TIER_MODE = 'block';
        const blocked = applyFreeTier(100);
        assert.equal(blocked.blocked, true);
        assert.equal(blocked.effectiveMaxItems, 0);
    } finally {
        if (restore.paying === undefined) delete process.env.APIFY_USER_IS_PAYING;
        else process.env.APIFY_USER_IS_PAYING = restore.paying;
        if (restore.tier === undefined) delete process.env.APIFY_USER_PRICING_TIER;
        else process.env.APIFY_USER_PRICING_TIER = restore.tier;
        if (restore.mode === undefined) delete process.env.FREE_TIER_MODE;
        else process.env.FREE_TIER_MODE = restore.mode;
    }
});

console.log(process.exitCode ? 'Smoke test FAILED' : 'Smoke test passed');
