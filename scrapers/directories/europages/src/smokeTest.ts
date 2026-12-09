/**
 * Network-free smoke test for the pure parts of the actor: input
 * normalization, search addressing, result-page reading, company-page reading,
 * contact helpers and the free-tier gate.
 *
 * Run: npm run test:smoke
 */
import { DEMO_TASKS, normalizeInput } from './normalizeInput.js';
import {
    categoryUrl,
    classifyEuropagesUrl,
    extractCompanyId,
    isEuropagesUrl,
    isLikelyCompanyId,
    companyIdentityMatches,
    keywordSlug,
    resolveCountrySlug,
    socialPlatformFor,
    toCompanyUrl,
} from './utils/slugs.js';
import { normalizeInternationalPhone, readCompanyPage, readResultPage } from './utils/parse.js';
import { applyProfile, applyWebsiteContacts, buildSearchRecord, emptyCompanyFields } from './utils/mapping.js';
import { extractContactsFromHtml, extractEmailsFromHtml, extractPhonesFromHtml } from './utils/websiteContact.js';
import { applyFreeTier } from './utils/paywall.js';
import { InputError, validateInput } from './runner.js';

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
check('keyword slug joins words', keywordSlug('  Stainless Steel  Fasteners '), 'stainless-steel-fasteners');
check('keyword slug drops accents', keywordSlug('Türkiye Bant'), 'turkiye-bant');
check('keyword slug expands ampersand', keywordSlug('Pipes & Fittings'), 'pipes-and-fittings');
check(
    'category url page 1',
    categoryUrl('adhesive tape', null),
    'https://www.europages.co.uk/companies/adhesive-tape.html',
);
check(
    'category url page 3 in market',
    categoryUrl('adhesive tape', 'germany', 2),
    'https://www.europages.co.uk/companies/germany/pg-3/adhesive-tape.html',
);
check('market resolves by name', resolveCountrySlug('France')?.slug, 'france');
check('market resolves by code', resolveCountrySlug('de')?.slug, 'germany');
check('market resolves alias', resolveCountrySlug('Holland')?.slug, 'netherlands');
check('multi-word market slug', resolveCountrySlug('united kingdom')?.slug, 'united kingdom');
check('unknown market is not faked', resolveCountrySlug('Atlantis'), null);
check(
    'company id from modern link',
    extractCompanyId('https://www.europages.co.uk/en/company/polytec-kunststoffverarbeitung-gmbh-co-kg-20121348'),
    '20121348',
);
check(
    'company id from classic link',
    extractCompanyId('https://www.europages.co.uk/POLYTEC-KUNSTSTOFFVERARBEITUNG-GMBH-CO-KG/DEU401921-552056001.html'),
    'DEU401921-552056001',
);
check('company id from bare id', extractCompanyId('20121348'), '20121348');
check(
    'company id from id-only link',
    extractCompanyId('https://www.europages.co.uk/en/company/-20121348'),
    '20121348',
);
check('bare id recognised', isLikelyCompanyId('20121348'), true);
check('bare text is not an id', isLikelyCompanyId('adhesive tape'), false);
check(
    'company url from id',
    toCompanyUrl('20121348'),
    'https://www.europages.co.uk/en/company/-20121348',
);
check('company url rejects other sites', toCompanyUrl('https://example.com/en/company/acme-1'), null);
check('isEuropagesUrl true', isEuropagesUrl('https://www.europages.de/companies/klebeband.html'), true);
check('isEuropagesUrl false', isEuropagesUrl('https://europages.co.uk.evil.com/'), false);
check('classify company link', classifyEuropagesUrl('https://www.europages.co.uk/en/company/acme-20121348'), 'company');
check('classify classic company link', classifyEuropagesUrl('https://www.europages.co.uk/ACME/DEU401921-552056001.html'), 'company');
check('classify results link', classifyEuropagesUrl('https://www.europages.co.uk/companies/adhesive-tape.html'), 'search');
check('classify market results link', classifyEuropagesUrl('https://www.europages.co.uk/companies/germany/pg-2/adhesive-tape.html'), 'search');
check('classify unrelated link', classifyEuropagesUrl('https://www.europages.co.uk/about-us'), null);
check('social platform', socialPlatformFor('https://de.linkedin.com/company/acme'), 'linkedin');

// Identity must survive the two link forms, and never accept a fallback page.
check(
    'identity: modern link matches canonical',
    companyIdentityMatches(
        'https://www.europages.co.uk/en/company/acme-adhesives-gmbh-20121348',
        'https://www.europages.co.uk/en/company/acme-adhesives-gmbh-20121348',
    ),
    true,
);
check(
    'identity: id-only link matches canonical',
    companyIdentityMatches(
        'https://www.europages.co.uk/en/company/-20121348',
        'https://www.europages.co.uk/en/company/acme-adhesives-gmbh-20121348',
    ),
    true,
);
check(
    'identity: classic link matches canonical by name',
    companyIdentityMatches(
        'https://www.europages.co.uk/BRUNO-UNGER-GMBH-CO-KG/DEU030545-00101.html',
        'https://www.europages.co.uk/en/company/bruno-unger-gmbh-co-kg-20048060',
    ),
    true,
);
check(
    'identity: fallback page for another company is rejected',
    companyIdentityMatches(
        'https://www.europages.co.uk/en/company/cupaso-deutschland-gmbh-22268487',
        'https://www.europages.co.uk/WYSEMONK-SOFTWARE-SOLUTIONS/00000005553072-001.html',
    ),
    false,
);
check('identity: missing canonical is rejected', companyIdentityMatches('https://www.europages.co.uk/en/company/acme-20121348', null), false);

// ── result page reading ──────────────────────────────────────────────────────
const RESULT_HTML = `
<div class="bg-navy-5" total="2465" page="1">
  <div data-test="search-results" total="2465" totalpages="83"></div>
  <div class="flex flex-col shadow-100 rounded bg-white company-tile">
    <a data-test="company-name" href="/en/company/acme-adhesives-gmbh-20121348"><h2>ACME ADHESIVES GMBH</h2></a>
    <div class="label"><span class="vis-flag de"></span><div class="truncate"><span>Germany</span>, <span class="city">Vreden</span></div></div>
    <div data-test="company-facts">
      <span data-test="founding-year">1988</span>
      <span data-test="employee-count">20-49</span>
      <span data-test="distribution-area">Delivery: Worldwide</span>
    </div>
    <span data-test="supplier-types">Manufacturer/Producer</span>
    <div data-test="description">...A family-owned supplier of industrial adhesives...</div>
    <span data-test="product-count">(108)</span>
    <span data-test="product-name">Cover film</span>
    <span data-test="product-name">Chip bags</span>
    <img data-test="company-logo" src="https://media.visable.com/acme.png">
  </div>
  <script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"ItemList","name":"adhesive tape","numberOfItems":30,"itemListElement":[{"@type":"ListItem","position":1,"item":{"@type":"Organization","name":"ACME ADHESIVES GMBH","url":"https://www.europages.co.uk/en/company/acme-adhesives-gmbh-20121348","address":{"@type":"PostalAddress","addressLocality":"Vreden","addressCountry":"DE"},"numberOfEmployees":{"@type":"QuantitativeValue","value":"20-49"}}}]}]}</script>
</div>`;

const parsed = readResultPage(RESULT_HTML);
check('result page company count', parsed.companies.length, 1);
check('result page total available', parsed.totalAvailable, 2465);
check('result page total pages', parsed.totalPages, 83);
check('result page has next page', parsed.hasNextPage, true);
const card = parsed.companies[0];
check('card name', card.name, 'ACME ADHESIVES GMBH');
check('card company id', card.companyId, '20121348');
check('card country', card.country, 'Germany');
check('card country code', card.countryCode, 'DE');
check('card city', card.city, 'Vreden');
check('card founding year', card.foundingYear, 1988);
check('card employee count', card.employeeCount, '20-49');
check('card delivery area', card.distributionArea, 'Worldwide');
check('card supplier types', card.supplierTypes, ['Manufacturer/Producer']);
check('card teaser trimmed', card.description, 'A family-owned supplier of industrial adhesives');
check('card product count', card.productCount, 108);
check('card products', card.products, ['Cover film', 'Chip bags']);
check('card logo absolute', card.logoUrl, 'https://media.visable.com/acme.png');

// ── company page reading ─────────────────────────────────────────────────────
const COMPANY_HTML = `
<div data-test="company-display-title">ACME ADHESIVES GMBH</div>
<span data-test="company-country">Germany</span>
<div data-test="company-address">Lise-Meitner-Strasse 13, Vreden 48691</div>
<span data-test="supplier-type">Manufacturer/Producer</span>
<span data-test="distribution-area">Delivery area: Worldwide</span>
<div data-test="company-description-full">A family-owned supplier of industrial adhesives and films.</div>
<a data-test="company-external-link" href="https://www.acme-adhesives.de/">Company's Website</a>
<span data-test="product-name">Cover film</span>
<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Organization","@id":"https://www.europages.co.uk/en/company/acme-adhesives-gmbh-20121348#organization","name":"ACME ADHESIVES GMBH","url":"https://www.europages.co.uk/en/company/acme-adhesives-gmbh-20121348","address":{"@type":"PostalAddress","streetAddress":"Lise-Meitner-Strasse 13","postalCode":"48691","addressLocality":"Vreden","addressCountry":"DE"},"description":"A family-owned supplier of industrial adhesives and films.","foundingDate":"1988","sameAs":"https://www.acme-adhesives.de/","keywords":["Adhesives","Packaging"],"contactPoint":[{"@type":"ContactPoint","contactType":"customer service","telephone":"+49256493170"}],"geo":{"@type":"GeoCoordinates","latitude":52.0180445,"longitude":6.7847648},"numberOfEmployees":{"@type":"QuantitativeValue","value":"20-49"}}]}</script>`;

const profile = readCompanyPage(COMPANY_HTML, 'https://www.europages.co.uk/en/company/acme-adhesives-gmbh-20121348');
check('profile name', profile.name, 'ACME ADHESIVES GMBH');
check(
    'profile resolved url',
    profile.resolvedUrl,
    'https://www.europages.co.uk/en/company/acme-adhesives-gmbh-20121348',
);
check('profile company id from own page', profile.companyId, '20121348');
check('profile country', profile.country, 'Germany');
check('profile country code', profile.countryCode, 'DE');
check('profile street', profile.street, 'Lise-Meitner-Strasse 13');
check('profile postal code', profile.postalCode, '48691');
check('profile city', profile.city, 'Vreden');
check('profile phone', profile.phone, '+49256493170');
check('profile website', profile.website, 'https://www.acme-adhesives.de/');
check('profile categories', profile.categories, ['Adhesives', 'Packaging']);
check('profile founding year', profile.foundingYear, 1988);
check('profile employee count', profile.employeeCount, '20-49');
check('profile product', profile.products, ['Cover film']);
check('profile geo', profile.geo, { lat: 52.0180445, lng: 6.7847648 });

// ── mapping ──────────────────────────────────────────────────────────────────
const task = normalizeInput({
    searchTasks: [{ what: 'adhesive tape', country: 'Germany' }],
} as never).searchTasks[0];
const row = buildSearchRecord(card, task, 1, 2465);
check('search row feature', row.featureType, 'search');
check('search row location', row.location, 'Vreden, Germany');
check('search row market', row.searchCountry, 'Germany');
check('search row label', row.searchTaskLabel, 'adhesive tape | Germany');
check('search row position', row.position, 1);

applyProfile(row, profile, 10);
check('enrich keeps name', row.name, 'ACME ADHESIVES GMBH');
check('enrich adds website', row.website, 'https://www.acme-adhesives.de/');
check('enrich adds street', row.street, 'Lise-Meitner-Strasse 13');
check('enrich joins location', row.location, 'Lise-Meitner-Strasse 13, Vreden, 48691, Germany');
check('enrich adds categories', row.categories, ['Adhesives', 'Packaging']);
check('enrich keeps products', row.products, ['Cover film']);
check('enrich flags details', row.detailsFetched, true);

const contacts = extractContactsFromHtml(`
  <a href="mailto:sales@acme-adhesives.de">Sales</a>
  <a href="tel:+49256493170">Call</a>
  <a href="https://de.linkedin.com/company/acme-adhesives">LinkedIn</a>
  <span>info@example.com</span><span>noreply@acme-adhesives.de</span>
`);
check('contacts email', contacts.emails, ['sales@acme-adhesives.de']);
check('contacts phone', contacts.phones, ['+49256493170']);
check('contacts social', contacts.socials.linkedin, 'https://de.linkedin.com/company/acme-adhesives');

applyWebsiteContacts(row, contacts);
check('website contacts set flag', row.leadDetails, true);
check('website contacts add email', row.emails, ['sales@acme-adhesives.de']);

// ── contact helpers ──────────────────────────────────────────────────────────
check('noreply dropped', extractEmailsFromHtml('<a href="mailto:noreply@acme.de">x</a>'), []);
check('image-ish email dropped', extractEmailsFromHtml('logo@2x.png@cdn.com'), []);
check('international phone normalized', normalizeInternationalPhone('+49 (0) 2564 93170'), '+490256493170');
check('national-only phone rejected', normalizeInternationalPhone('02564 93170'), '+0256493170');
check('short number rejected', normalizeInternationalPhone('12345'), null);
check('website phone list', extractPhonesFromHtml('<a href="tel:0049 2564 93170">call</a>'), ['+49256493170']);

// ── input normalization ──────────────────────────────────────────────────────
const demo = normalizeInput({} as never);
check('empty input runs demo tasks', demo.searchTasks.length, DEMO_TASKS.length);
check('demo has a market', demo.searchTasks[0].countrySlug, 'germany');
check('lead details default on', demo.enableLeadDetails, true);
check('search default on', demo.enableSearch, true);
check('company profiles default off', demo.enableCompanyDetails, false);
check('product cap default', demo.maxProductsPerCompany, 10);
check('max results default', demo.maxResultsPerTask, 10);

const blank = normalizeInput({ searchTasks: [{ what: '   ' }] } as never);
check('blank search term dropped', blank.searchTasks.length, 0);
const unknownMarket = normalizeInput({ searchTasks: [{ what: 'pumps', country: 'Atlantis' }] } as never);
check('unknown market keeps the term', unknownMarket.searchTasks[0].what, 'pumps');
check('unknown market has no filter', unknownMarket.searchTasks[0].countrySlug, null);

// ── input validation ─────────────────────────────────────────────────────────
function throwsInputError(input: Record<string, unknown>, fragment: string): boolean {
    try {
        validateInput(normalizeInput(input as never));
        return false;
    } catch (error) {
        return error instanceof InputError && error.message.includes(fragment);
    }
}

check(
    'validation: nothing enabled',
    throwsInputError({ enableSearch: false }, 'No features enabled'),
    true,
);
check(
    'validation: search with no usable terms',
    throwsInputError({ enableSearch: true, searchTasks: [{ what: '  ' }] }, 'no search terms are defined'),
    true,
);
check(
    'validation: company profiles with no targets',
    throwsInputError({ enableSearch: false, enableCompanyDetails: true }, 'company links and company ids lists are empty'),
    true,
);
check(
    'validation: scrape by url with no urls',
    throwsInputError({ enableSearch: false, enableScrapeByUrl: true }, 'URL list is empty'),
    true,
);
check(
    'validation: scrape by url rejects other sites',
    throwsInputError(
        { enableSearch: false, enableScrapeByUrl: true, scrapeUrls: ['https://example.com/x'] },
        'Europages links only',
    ),
    true,
);
check(
    'validation: bad webhook url',
    throwsInputError({ enableSearch: true, webhookUrl: 'not-a-url' }, 'Webhook URL must be a valid http or https address'),
    true,
);
check('validation: demo input passes', throwsInputError({}, 'never'), false);

// ── free-tier gate ───────────────────────────────────────────────────────────
delete process.env.APIFY_USER_IS_PAYING;
delete process.env.APIFY_USER_PRICING_TIER;
check('local run is uncapped', applyFreeTier(100).effectiveMaxItems, 100);

process.env.APIFY_USER_IS_PAYING = 'false';
process.env.APIFY_USER_PRICING_TIER = 'FREE';
check('free run is capped', applyFreeTier(100).effectiveMaxItems, 2);
check('free run is limited', applyFreeTier(100).limited, true);

process.env.APIFY_USER_IS_PAYING = 'true';
check('paying run is uncapped', applyFreeTier(100).effectiveMaxItems, 100);
check('paying run is not limited', applyFreeTier(100).limited, false);

process.env.APIFY_USER_IS_PAYING = 'false';
process.env.FREE_TIER_MODE = 'block';
check('block mode yields nothing', applyFreeTier(100).effectiveMaxItems, 0);
check('block mode flags blocked', applyFreeTier(100).blocked, true);
delete process.env.FREE_TIER_MODE;
delete process.env.APIFY_USER_IS_PAYING;
delete process.env.APIFY_USER_PRICING_TIER;

// ── empty row shape ──────────────────────────────────────────────────────────
check('empty row is named', emptyCompanyFields().name, '');
check('empty row lists', emptyCompanyFields().products, []);

console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed');
process.exit(failures ? 1 : 0);
