/**
 * Network-free smoke test for the pure parts of the actor: input normalization,
 * keyword/location shaping, listing parsing, listing-detail parsing, and contact
 * helpers.
 *
 * Run: npm run test:smoke
 */
import { normalizeInput } from './normalizeInput.js';
import { mergeBusiness, normalizeUkPhone, parseAddress, parseBusinessPage, parseSearchListing } from './utils/parse.js';
import { extractBusinessId, normalizeKeyword, normalizeLocation, searchUrl, toProfileUrl } from './utils/slugs.js';
import { applyContactDiscovery, buildBaseRecord } from './utils/mapping.js';
import { extractContactsFromHtml } from './utils/websiteContact.js';
import { discoverEmailsFromWebsite } from './utils/emailDiscovery.js';
import type { YellClient } from './utils/yellClient.js';
import type { BusinessRecord } from './types.js';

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

function checkTruthy(label: string, actual: unknown): void {
    const ok = Boolean(actual);
    if (!ok) {
        failures += 1;
        console.error(`FAIL ${label} (got ${JSON.stringify(actual)})`);
    } else {
        console.log(`ok   ${label}`);
    }
}

// ── keyword + location shaping ───────────────────────────────────────────────
check('keyword trimmed', normalizeKeyword('  indian   restaurants '), 'indian restaurants');
check('location town', normalizeLocation('Bristol'), 'Bristol');
check('location with country suffix', normalizeLocation('Leeds, UK'), 'Leeds');
check('location with region suffix', normalizeLocation('Cardiff, Wales'), 'Cardiff');
check('search url page 1', searchUrl('plumbers', 'Bristol'), 'https://www.yell.com/ucs/UcsSearchAction.do?keywords=plumbers&location=Bristol');
check('search url page 3', searchUrl('plumbers', 'Bristol', 3), 'https://www.yell.com/ucs/UcsSearchAction.do?keywords=plumbers&location=Bristol&pageNum=3');
check('business id extracted', extractBusinessId('https://www.yell.com/biz/mogford-prescott-ltd-bristol-7860112/'), '7860112');
check('business id from slug', extractBusinessId('mogford-prescott-ltd-bristol-7860112'), '7860112');
check('listing url passthrough', toProfileUrl('https://www.yell.com/biz/mogford-prescott-ltd-bristol-7860112/'), 'https://www.yell.com/biz/mogford-prescott-ltd-bristol-7860112/');
check('listing url rejects other sites', toProfileUrl('https://example.com/biz/foo-123'), null);
check('uk phone landline', normalizeUkPhone('0117 2050596'), '+441172050596');
check('uk phone mobile', normalizeUkPhone('07537 149707'), '+447537149707');
check('uk phone freephone', normalizeUkPhone('0800 135 7008'), '+448001357008');
check('uk phone e164', normalizeUkPhone('+44 7453 348767'), '+447453348767');
check('non-uk phone rejected', normalizeUkPhone('(512) 555-0142'), undefined);

// ── address shaping ──────────────────────────────────────────────────────────
const addr = parseAddress('0.6 mi | 46 Park St, Bristol, BS1 5JG');
check('address full', addr.address, '46 Park St, Bristol, BS1 5JG');
check('address street', addr.streetAddress, '46 Park St');
check('address town', addr.town, 'Bristol');
check('address postcode', addr.postcode, 'BS1 5JG');
const served = parseAddress('We serve Bristol');
check('service area parsed', served.areaServed, 'Bristol');

// ── input normalization ─────────────────────────────────────────────────────
const normalized = normalizeInput({
    enableSearch: true,
    searchTasks: [{ keyword: 'Plumbers', location: 'bristol', maxResults: 7 }],
    maxItems: 25,
});
check('normalized task count', normalized.searchTasks.length, 1);
check('normalized keyword slug', normalized.searchTasks[0].keywordSlug, 'Plumbers');
check('normalized location slug', normalized.searchTasks[0].locationSlug, 'bristol');
check('normalized per-task cap', normalized.searchTasks[0].maxResults, 7);
check('normalized defaults details on', normalized.enableBusinessDetails, true);
check('normalized defaults contact discovery off', normalized.enableContactDiscovery, false);
check('normalized defaults find emails off', normalized.fetchEmails, false);
check('find emails toggle honoured', normalizeInput({ fetchEmails: true }).fetchEmails, true);
check('empty input yields no tasks', normalizeInput({}).searchTasks.length, 0);

// ── listing parsing ─────────────────────────────────────────────────────────
const cardHtml = `
<html><body>
<article class="businessCapsule businessCapsule-standard">
  <meta itemprop="url" content="https://www.yell.com//biz/mogford-prescott-ltd-bristol-7860112/">
  <meta itemprop="logo image" content="https://c.yell.com/logo.png">
  <h2 class="businessCapsule--name" itemprop="name">Mogford Prescott Ltd</h2>
  <span class="businessCapsule--classification">Plumbers</span>
  <h3 class="businessCapsule--strapline" itemprop="description">Long established family business</h3>
  <div class="businessCapsule--ratings">
    <a href="/biz/mogford-prescott-ltd-bristol-7860112/#reviews">
      <span class="starRating" title="4.5 out of 5 stars from 12 ratings"></span>
      <span class="starRating--average">4.5</span>
      <span class="starRating--total">(<span>12 Ratings</span>)</span>
    </a>
  </div>
  <div class="business--telephoneContent">
    <span class="business--telephonePrefix">Landline</span>
    <span class="business--telephoneNumber" itemprop="telephone">0117 2050596</span>
  </div>
  <span class="businessCapsule--address">0.6 mi | 46 Park St, Bristol, BS1 5JG</span>
  <ul>
    <li class="businessCapsule--servicesItem">Leaks</li>
    <li class="businessCapsule--servicesItem">Taps</li>
  </ul>
</article>
<article class="businessCapsule businessCapsule-standard">
  <meta itemprop="url" content="https://www.yell.com//biz/mogford-prescott-ltd-bristol-7860112/">
  <h2 class="businessCapsule--name" itemprop="name">Mogford Prescott Ltd (duplicate card)</h2>
</article>
</body></html>`;

const listed = parseSearchListing(cardHtml, { keyword: 'plumbers', location: 'Bristol', taskIndex: 0, taskLabel: 'plumbers | Bristol' });
check('listing row count (deduped)', listed.length, 1);
check('listing name', listed[0]?.name, 'Mogford Prescott Ltd');
check('listing url', listed[0]?.profileUrl, 'https://www.yell.com/biz/mogford-prescott-ltd-bristol-7860112/');
check('listing business id', listed[0]?.businessId, '7860112');
check('listing phone', listed[0]?.phone, '+441172050596');
check('listing category', listed[0]?.primaryCategory, 'Plumbers');
check('listing rating', listed[0]?.rating, 4.5);
check('listing review count', listed[0]?.reviewCount, 12);
check('listing town', listed[0]?.town, 'Bristol');
check('listing postcode', listed[0]?.postcode, 'BS1 5JG');
check('listing services', listed[0]?.services, ['Leaks', 'Taps']);
check('listing task traceability', listed[0]?.searchTaskLabel, 'plumbers | Bristol');
check('listing details flag false before enrich', listed[0]?.businessDetails, false);

// ── business detail parsing ─────────────────────────────────────────────────
const bizHtml = `
<html><head><title>Mogford Prescott Ltd | Plumbers - Yell</title></head><body>
<h1 itemprop="name">Mogford Prescott Ltd</h1>
<a itemprop="url" href="https://www.mogfordprescott.co.uk">Website</a>
<div class="business--telephoneContent">
  <span class="business--telephonePrefix">Landline</span>
  <span class="business--telephoneNumber" itemprop="telephone">0117 2050596</span>
</div>
<div itemprop="address" itemscope itemtype="https://schema.org/PostalAddress">
  <span itemprop="streetAddress">46 Park St</span>, <span itemprop="addressLocality">Bristol</span>, <span itemprop="postalCode">BS1 5JG</span>
</div>
<div itemprop="geo" itemscope itemtype="https://schema.org/GeoCoordinates">
  <meta itemprop="latitude" content="051.45430">
  <meta itemprop="longitude" content="-002.6020">
</div>
<meta itemprop="ratingValue" content="4.5">
<meta itemprop="reviewCount" content="12">
<nav class="businessContent--breadcrumbs"><a>Home</a><a>Plumbers</a><a>Bristol</a></nav>
<h2 class="businessContent--heading text-h4">Business overview</h2>
<div class="business--aboutUs">Long established family business serving Bristol since 1982.</div>
<div class="reviewsList">
  <div class="review" itemprop="review">
    <div class="review--name"><a href="/reviews/user/JaneDoe">JaneDoe</a></div>
    <div class="review--date" itemprop="datePublished" datetime="2022-03-09T06:16:42Z">09 Mar 2022</div>
    <h3 class="review--title" itemprop="headline">Great service</h3>
    <span class="review--stars starRating"><span class="utils-hidden starRating--value" itemprop="ratingValue">5</span></span>
    <div class="review--content" itemprop="reviewBody">Fast and tidy, would use again.</div>
  </div>
</div>
</body></html>`;

const base: BusinessRecord = buildBaseRecord('mogford-prescott-ltd-bristol-7860112', 'search', { keyword: 'plumbers', location: 'Bristol' });
const enriched = mergeBusiness(base, parseBusinessPage(bizHtml, base, { maxReviews: 2 }));
check('detail name', enriched.name, 'Mogford Prescott Ltd');
check('detail phone', enriched.phone, '+441172050596');
check('detail website', enriched.website, 'https://www.mogfordprescott.co.uk');
check('detail town', enriched.town, 'Bristol');
check('detail postcode', enriched.postcode, 'BS1 5JG');
check('detail rating', enriched.rating, 4.5);
check('detail scale', enriched.ratingScale, 5);
check('detail review count', enriched.reviewCount, 12);
check('detail latitude', enriched.latitude, 51.4543);
check('detail longitude', enriched.longitude, -2.602);
check('detail primary category', enriched.primaryCategory, 'Plumbers');
check('detail about', enriched.description, 'Long established family business serving Bristol since 1982.');
check('detail details flag', enriched.businessDetails, true);
check('detail review capture', enriched.reviews?.length, 1);
check('detail review author', enriched.reviews?.[0]?.author, 'JaneDoe');
check('detail review rating', enriched.reviews?.[0]?.rating, 5);

// A truncated listing name is corrected by the detail page name.
const truncated = mergeBusiness({ ...base, name: 'BS1' }, { name: 'BS1 Tilers', businessDetails: true });
check('detail name overrides placeholder', truncated.name, 'BS1 Tilers');

// ── contact helpers ─────────────────────────────────────────────────────────
const contacts = extractContactsFromHtml(`
  <a href="mailto:office@mogfordprescott.co.uk">Email</a>
  <a href="tel:+441172050596">Call</a>
  <a href="https://www.facebook.com/mogfordprescott">Facebook</a>
  <a href="mailto:noreply@example.com">noreply</a>
`);
check('email extracted', contacts.emails, ['office@mogfordprescott.co.uk']);
check('phone extracted', contacts.phones, ['+441172050596']);
checkTruthy('social extracted', contacts.socialMedia.facebook);

const withContacts = applyContactDiscovery(base, {
    emails: ['office@mogfordprescott.co.uk'],
    phones: ['+441172050596'],
    socialMedia: { facebook: 'https://www.facebook.com/mogfordprescott', twitter: null, linkedin: null, instagram: null, youtube: null, tiktok: null, pinterest: null },
    website: 'https://www.mogfordprescott.co.uk',
    websiteDomain: 'mogfordprescott.co.uk',
    websiteConfidence: 'high',
    websiteScore: 105,
}, '+441172050596');
check('discovery website', withContacts.website, 'https://www.mogfordprescott.co.uk');
check('discovery best email', withContacts.email, 'office@mogfordprescott.co.uk');
check('discovery facebook', withContacts.facebookUrl, 'https://www.facebook.com/mogfordprescott');

// ── email discovery from an already-known website ───────────────────────────
// A business site whose address is only on the contact page, reached via the
// homepage. The reader is stubbed so the test stays network-free.
const siteNoEmail = '<html><body><h1>Acme Plumbing Ltd</h1><a href="/contact">Contact us</a></body></html>';
const siteWithEmail = '<html><body><a href="mailto:hello@acme-plumbing.co.uk">Email us</a></body></html>';
const fakeSiteClient = {
    fetchExternalHtml: async (url: string) => (/contact/i.test(url) ? siteWithEmail : siteNoEmail),
} as unknown as YellClient;

const knownWebsiteRow = { ...base, name: 'Acme Plumbing Ltd', website: 'https://www.acme-plumbing.co.uk' };
const emailRow = await discoverEmailsFromWebsite(fakeSiteClient, knownWebsiteRow);
check('email discovered from website', emailRow.emails, ['hello@acme-plumbing.co.uk']);
check('best email chosen', emailRow.email, 'hello@acme-plumbing.co.uk');
check('email discovery flagged', emailRow.emailDiscovery, true);
check('website domain filled', emailRow.websiteDomain, 'acme-plumbing.co.uk');

const noWebsiteRow = await discoverEmailsFromWebsite(fakeSiteClient, { ...base, name: 'Acme Plumbing Ltd' });
check('no website means no email read', noWebsiteRow.emailDiscovery, undefined);
check('no website leaves emails untouched', noWebsiteRow.emails, undefined);

console.log(failures === 0 ? '\nAll smoke checks passed.' : `\n${failures} smoke check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
