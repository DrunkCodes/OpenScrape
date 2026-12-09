/**
 * Offline parser smoke test (no network): verifies the search-card and
 * detail parsers against inline fixtures. Run: npm run smoke
 */
import {
    extractJobIdFromUrl,
    hasJobCards,
    humanizeEmploymentType,
    parseJobDetail,
    parseSearchCards,
    parseTotalResults,
    stripLocationSuffix,
} from './utils/mapping.js';
import { companyPath, detailPathForId, searchPath, slugify } from './utils/efinancialcareersClient.js';

const SEARCH_FIXTURE = `
<div class="search-result-wrapper jobs-count"><h1>Jobs on <span>eFinancialCareers</span> (71,024)</h1></div>
<efc-job-card class="w-100 job-card" data-gtm-id="pCgwYY4v78pnZcUv">
<div class="component-card component-card-job-search">
<div class="logo-image-wrapper"><efc-card-image>
<img efcimage itemprop="image" src="/img/resize=width:48/abc" alt="Oxford Knight" title="Oxford Knight">
</efc-card-image></div>
<div class="card-info row g-0 flex-column w-100"><efc-card-details>
<div class="d-flex justify-content-between align-items-baseline"><div class="title">
<a efclink class="font-subtitle-3-medium job-title job-title-spacing" id="pCgwYY4v78pnZcUv"
href="https://www.efinancialcareers.co.uk/jobs-United_Kingdom-London-Lead_Software_Developer.id24889625"
title="Lead Software Developer - Options Market Making"><h3>Lead Software Developer</h3></a>
</div></div>
<div class="font-body-3 company col"> Oxford Knight </div>
<div class="font-helper-text location col">
<span class="dot-divider">London, United Kingdom</span>
<span class="dot-divider">Permanent</span>
</div>
</efc-card-details>
<efc-card-footer><div class="d-flex info-container">
<div><span class="dot-divider-after last-job-criteria">up to £275k base</span></div>
<div><efc-job-meta><span class="font-helper-text dot-divider"> 1 minute ago </span></efc-job-meta></div>
</div></efc-card-footer></div></div>
</efc-job-card>`;

const DETAIL_FIXTURE = `
<html><head>
<script type="application/ld+json">
{"@context":"https://schema.org","@type":"JobPosting","title":"Lead Software Developer | London, UK",
"description":"<p>Build trading systems for a leading quant fund.</p>",
"datePosted":"2026-10-14","employmentType":["FULL_TIME","PERMANENT"],
"baseSalary":{"@type":"MonetaryAmount","currency":"GBP","value":{"@type":"QuantitativeValue","value":"Competitive","unitText":"YEAR"}},
"hiringOrganization":{"@type":"Organization","name":"Oxford Knight","sameAs":"https://www.efinancialcareers.co.uk/companies/Oxford_Knight-8318"},
"jobLocation":{"@type":"Place","address":{"@type":"PostalAddress","addressLocality":"London","addressRegion":"England","addressCountry":"GB"}},
"identifier":{"@type":"PropertyValue","value":"24889625"}}
</script>
</head><body>
<h1 class="font-heading-3">Lead Software Developer</h1>
<a class="dot-divider companyInfo" href="https://www.efinancialcareers.co.uk/companies/Oxford_Knight-8318">Oxford Knight</a>
</body></html>`;

let failures = 0;
function check(label: string, cond: boolean): void {
    console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}`);
    if (!cond) failures += 1;
}

check('search fixture has cards', hasJobCards(SEARCH_FIXTURE));
const cards = parseSearchCards(SEARCH_FIXTURE, 'www.efinancialcareers.co.uk');
check(`one card parsed (got ${cards.length})`, cards.length === 1);
check('card job_id', cards[0]?.jobId === '24889625');
check('card title', cards[0]?.title === 'Lead Software Developer - Options Market Making');
check('card company', cards[0]?.company === 'Oxford Knight');
check('card location', cards[0]?.location === 'London, United Kingdom');
check('card job type', cards[0]?.jobType === 'Permanent');
check('card salary', cards[0]?.salary === 'up to £275k base');
check('card posted', cards[0]?.postedDateText === '1 minute ago');
check('card jobUrl', cards[0]?.jobUrl === 'https://www.efinancialcareers.co.uk/jobs-United_Kingdom-London-Lead_Software_Developer.id24889625');
check('total results', parseTotalResults(SEARCH_FIXTURE) === 71024);

const detail = parseJobDetail(
    DETAIL_FIXTURE,
    'www.efinancialcareers.co.uk',
    'https://www.efinancialcareers.co.uk/jobs-x.id24889625',
);
check('detail parsed', Boolean(detail));
check('detail title strips location suffix', detail?.title === 'Lead Software Developer');
check('detail company', detail?.company === 'Oxford Knight');
check('detail location expands country', detail?.location === 'London, England, United Kingdom');
check('detail salary unwraps amount object', detail?.salary === 'Competitive');
check('detail job type humanized', detail?.jobType === 'Full time, Permanent');
check('humanize single code', humanizeEmploymentType('CONTRACTOR') === 'Contract');
check('strip suffix needs city match', stripLocationSuffix('Analyst | Great Role', 'London, United Kingdom') === 'Analyst | Great Role');
check('detail jobId', detail?.jobId === '24889625');
check('detail description', detail?.descriptionText === 'Build trading systems for a leading quant fund.');

check('extract id from detail url', extractJobIdFromUrl('https://www.efinancialcareers.co.uk/jobs-United_Kingdom-London-X.id24889625') === '24889625');
check('search path with location', searchPath('Senior Analyst', 'New York') === '/jobs/senior-analyst-in-new-york');
check('search path bare', searchPath('compliance') === '/jobs/compliance');
check('company path', companyPath('Goldman Sachs') === '/jobs/at-goldman-sachs');
check('detail path for id', detailPathForId('24889625') === '/jobs-x.id24889625');
check('slugify', slugify('  Fixed Income & FX  ') === 'fixed-income-and-fx');

process.exit(failures ? 1 : 0);
