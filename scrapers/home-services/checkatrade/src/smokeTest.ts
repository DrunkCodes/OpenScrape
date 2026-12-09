/**
 * Network-free smoke test for the pure parts of the actor: input normalization,
 * trade/area shaping, listing parsing, profile parsing, and contact helpers.
 *
 * Run: npm run test:smoke
 */
import { normalizeInput } from './normalizeInput.js';
import { mergeTrade, normalizeUkPhone, parseDirectoryListing, parseProfilePage } from './utils/parse.js';
import { normalizeArea, normalizeTrade, searchUrl, toProfileUrl } from './utils/slugs.js';
import { buildBaseRecord, applyContactDiscovery } from './utils/mapping.js';
import { extractContactsFromHtml } from './utils/websiteContact.js';
import type { TradeRecord } from './types.js';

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

// ── trade + area shaping ─────────────────────────────────────────────────────
check('trade alias plumbers', normalizeTrade('plumbers'), 'Plumber');
check('trade alias gas engineer', normalizeTrade('gas engineer'), 'Central-Heating');
check('trade alias unknown', normalizeTrade('thatched roof specialist'), 'Thatched-Roof-Specialist');
check('area town', normalizeArea('Bristol'), 'Bristol');
check('area postcode', normalizeArea('kt1'), 'KT1');
check('area multi-word', normalizeArea('City Of Edinburgh'), 'City-Of-Edinburgh');
check('area with country suffix', normalizeArea('Leeds, UK'), 'Leeds');
check('search url page 1', searchUrl('Plumber', 'Bristol'), 'https://www.checkatrade.com/Search/Plumber/in/Bristol');
check('search url page 3', searchUrl('Plumber', 'Bristol', 3), 'https://www.checkatrade.com/Search/Plumber/in/Bristol?page=3');
check('profile url passthrough', toProfileUrl('https://www.checkatrade.com/trades/hqplumbing'), 'https://www.checkatrade.com/trades/hqplumbing');
check('profile url rejects other sites', toProfileUrl('https://example.com/trades/x'), null);
check('uk phone mobile', normalizeUkPhone('07453 348767'), '+447453348767');
check('uk phone e164', normalizeUkPhone('+44 7453 348767'), '+447453348767');
check('uk phone landline', normalizeUkPhone('0117 496 0123'), '+441174960123');
check('uk phone with local prefix', normalizeUkPhone('tel:07453 348767'), '+447453348767');
check('non-uk phone rejected', normalizeUkPhone('(512) 555-0142'), undefined);
check('invalid uk length rejected', normalizeUkPhone('+4411794960123'), undefined);

// ── input normalization ─────────────────────────────────────────────────────
const normalized = normalizeInput({
    enableSearch: true,
    searchTasks: [{ trade: 'Plumbers', location: 'bristol', maxResults: 7 }],
    maxItems: 25,
});
check('normalized task count', normalized.searchTasks.length, 1);
check('normalized trade slug', normalized.searchTasks[0].tradeSlug, 'Plumber');
check('normalized area slug', normalized.searchTasks[0].locationSlug, 'Bristol');
check('normalized per-task cap', normalized.searchTasks[0].maxResults, 7);
check('normalized defaults enrich on', normalized.enableProfileDetails, true);
check('normalized defaults contact discovery off', normalized.enableContactDiscovery, false);

const defaultsRun = normalizeInput({});
check('empty input still yields a demo task', defaultsRun.searchTasks.length, 0);

// ── listing parsing ─────────────────────────────────────────────────────────
const cardHtml = `
<html><body><ul>
<li aria-label="HQ Plumbing" itemtype="http://schema.org/HomeAndConstructionBusiness">
  <meta itemprop="url" content="/trades/hqplumbing">
  <meta itemprop="areaServed" content="Bristol">
  <meta itemprop="telephone" content="+447453348767">
  <meta itemprop="logo" content="https://images.example/logo.png">
  <meta itemprop="description" content="Plumbing and heating services">
  <div>
    <a href="/trades/hqplumbing#categoryId=20&amp;location=Bristol"><h4 itemprop="name">HQ Plumbing</h4></a>
    <p>9.93</p><span>(191 reviews)</span>
    <div><svg></svg><p>Operates in Bristol</p></div>
    <h5>Services &amp; skills</h5><div><span>Plumber</span><span>Radiator Installation</span></div>
    <h3>£1,000 guarantee T&amp;Cs apply</h3>
  </div>
</li>
<li aria-label="Not a business"><span>BS30</span></li>
</ul></body></html>`;

const listed = parseDirectoryListing(cardHtml, { trade: 'Plumber', location: 'Bristol', taskIndex: 0, taskLabel: 'Plumber | Bristol' });
check('listing row count', listed.length, 1);
check('listing name', listed[0]?.name, 'HQ Plumbing');
check('listing profile url', listed[0]?.profileUrl, 'https://www.checkatrade.com/trades/hqplumbing');
check('listing member key', listed[0]?.memberId, 'hqplumbing');
check('listing phone', listed[0]?.phone, '+447453348767');
check('listing score', listed[0]?.score, 9.93);
check('listing review count', listed[0]?.reviewCount, 191);
check('listing skills', listed[0]?.skills, ['Plumber', 'Radiator Installation']);
check('listing area', listed[0]?.areaServed, 'Bristol');
check('listing task traceability', listed[0]?.searchTaskLabel, 'Plumber | Bristol');
check('listing enrich flag false before details', listed[0]?.profileDetails, false);

// ── profile parsing ─────────────────────────────────────────────────────────
const profileHtml = `
<html><head><title>HQ Plumbing | Plumber | Bristol | Checkatrade</title>
<script type="application/ld+json">${JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'LocalBusiness',
    name: 'HQ Plumbing',
    description: 'Verified plumber in Bristol, rated 9.93/10 from 191 reviews on Checkatrade.',
    url: '/trades/hqplumbing',
    telephone: '07453 348767',
    address: { '@type': 'PostalAddress', addressLocality: 'Bristol' },
    areaServed: ['Bristol'],
    knowsAbout: ['Radiator Installation', 'Bathroom & Kitchen Plumbing'],
    aggregateRating: { '@type': 'AggregateRating', ratingValue: 9.93, reviewCount: 191, bestRating: 10, worstRating: 0 },
    review: [
        { '@type': 'Review', author: { '@type': 'Person', name: 'Mel K' }, datePublished: '2026-09-22T23:27:50.594Z', reviewRating: { '@type': 'Rating', ratingValue: 10 }, reviewBody: 'Customer service was excellent throughout.' },
        { '@type': 'Review', author: { '@type': 'Person', name: 'Sam T' }, datePublished: '2026-09-10T10:00:00.000Z', reviewRating: { '@type': 'Rating', ratingValue: 9 }, reviewBody: 'Neat work and tidy finish.' }
    ]
})}</script>
<script type="application/ld+json">${JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'Service',
    serviceType: 'Radiator Installation, Bathroom & Kitchen Plumbing',
    provider: { '@type': 'LocalBusiness', name: 'HQ Plumbing' },
    areaServed: 'Bristol',
})}</script>
</head><body>
<h1>HQ Plumbing</h1><h2>Bristol</h2>
<h3>Checkatrade member since March 2023</h3>
<h2>This trade passed up to 12 Checkatrade vetting checks</h2>
<h3>£1,000 guarantee T&Cs apply</h3>
{"primaryCategory":{"id":20,"label":"Plumber"}}
<img src="https://api.checkatrade.com/v1/media-service/media/abc123/content">
</body></html>`;

const base: TradeRecord = buildBaseRecord('hqplumbing', 'search', { trade: 'Plumber', location: 'Bristol' });
const enriched = mergeTrade(base, parseProfilePage(profileHtml, base, { maxReviews: 2 }));
check('profile name', enriched.name, 'HQ Plumbing');
check('profile phone', enriched.phone, '+447453348767');
check('profile town', enriched.town, 'Bristol');
check('profile score', enriched.score, 9.93);
check('profile scale', enriched.ratingScale, 10);
check('profile review count', enriched.reviewCount, 191);
check('profile services', enriched.services, ['Radiator Installation', 'Bathroom & Kitchen Plumbing']);
check('profile member since', enriched.memberSince, 'March 2023');
check('profile vetting checks', enriched.vettingChecks, 12);
check('profile primary category', enriched.primaryCategory, 'Plumber');
check('profile enrich flag', enriched.profileDetails, true);
check('profile review capture', enriched.reviews?.length, 2);
check('profile review author', enriched.reviews?.[0]?.author, 'Mel K');
check('profile photos captured', (enriched.photos ?? []).length, 1);

// A truncated listing name is corrected by the profile name.
const truncated = mergeTrade(
    { ...base, name: 'BS30' },
    { name: 'BS30 Tilers', profileDetails: true },
);
check('profile name overrides truncated listing name', truncated.name, 'BS30 Tilers');
const untouched = mergeTrade({ ...base, name: 'Keep Me Ltd' }, { profileDetails: true });
check('listing name kept when profile has none', untouched.name, 'Keep Me Ltd');

// ── contact helpers ─────────────────────────────────────────────────────────
const contacts = extractContactsFromHtml(`
  <a href="mailto:office@hqplumbing.co.uk">Email</a>
  <a href="tel:+441174960123">Call</a>
  <a href="https://www.facebook.com/hqplumbing">Facebook</a>
  <a href="mailto:noreply@example.com">noreply</a>
`);
check('email extracted', contacts.emails, ['office@hqplumbing.co.uk']);
check('phone extracted', contacts.phones, ['+441174960123']);
checkTruthy('social extracted', contacts.socialMedia.facebook);

const withContacts = applyContactDiscovery(base as TradeRecord, {
    emails: ['office@hqplumbing.co.uk'],
    phones: ['+441174960123'],
    socialMedia: { facebook: 'https://www.facebook.com/hqplumbing', twitter: null, linkedin: null, instagram: null, youtube: null, tiktok: null, pinterest: null },
    website: 'https://hqplumbing.co.uk',
    websiteDomain: 'hqplumbing.co.uk',
    websiteConfidence: 'high',
    websiteScore: 105,
}, '+447453348767');
check('discovery website', withContacts.website, 'https://hqplumbing.co.uk');
check('discovery best email', withContacts.email, 'office@hqplumbing.co.uk');
check('discovery phones merged', (withContacts.phones ?? []).length, 2);
check('discovery facebook', withContacts.facebookUrl, 'https://www.facebook.com/hqplumbing');

console.log(failures === 0 ? '\nAll smoke checks passed.' : `\n${failures} smoke check(s) failed.`);
process.exit(failures === 0 ? 0 : 1);
