/**
 * Offline smoke checks for the Guardian Jobs parsers.
 * Run: node ./node_modules/tsx/dist/cli.mjs src/smokeTest.ts
 */
import { parseSearchPage, parseJobPage, hasNextPage } from './utils/guardianJobsParsers.js';
import { normalizeJobUrl } from './utils/guardianJobsClient.js';
import { normalizeInput } from './normalizeInput.js';
import { validateInput } from './runner.js';

const SEARCH_HTML = `<ul id="listing" class="lister cf block">
<li class="lister__item cf" id="item-10176064">
<div class="lister__details cf js-clickable">
<h3 class="lister__header"><a href="/job/10176064/clerk-to-governors/" class="js-clickable-area-link"><span>Clerk to Governors</span></a></h3>
<img data-src="//jobs.theguardian.com/getasset/abc/;w=200" alt="ARK SCHOOLS logo" class="lister__logo rec-logo">
<ul class="lister__meta">
<li class="lister__meta-item lister__meta-item--location">London</li>
<li class="lister__meta-item lister__meta-item--salary">£14,678 - £16,054 per annum (part-time, 20 hours/week)</li>
<li class="lister__meta-item lister__meta-item--recruiter">ARK SCHOOLS</li>
</ul>
<p class="lister__description js-clamp-2">Clerk to Governors reports to...</p>
</div>
<div class="lister__footer cf"><ul class="job-actions"><li class="job-actions__action pipe"><span class="text-error">6 days left</span></li></ul></div>
</li></ul>`;

const DETAIL_HTML = `<html><head><title>Clerk to Governors job with ARK SCHOOLS | 10176064</title></head><body>
<h1 class="mds-font-s6">Clerk to Governors</h1>
<dl class="mds-list mds-list--definition"><dt class="mds-list__key">Employer</dt><dd class="mds-list__value"><a href="/employer/x">ARK SCHOOLS</a></dd>
<dt class="mds-list__key">Location</dt><dd class="mds-list__value">London</dd>
<dt class="mds-list__key">Salary</dt><dd class="mds-list__value">£14,678 - £16,054 per annum</dd>
<dt class="mds-list__key">Closing date</dt><dd class="mds-list__value">20 Oct 2026</dd>
<dt class="mds-list__key">Contract</dt><dd class="mds-list__value">Permanent</dd>
<dt class="mds-list__key">Hours</dt><dd class="mds-list__value">Part-time</dd></dl>
<section id="job-description"><div class="mds-prose"><p>Full description here.</p></div></section>
</body></html>`;

function assert(cond: boolean, msg: string): void {
    if (!cond) throw new Error(`smoke failed: ${msg}`);
    console.log(`ok: ${msg}`);
}

const cards = parseSearchPage(SEARCH_HTML, {
    searchQuery: 'teacher',
    searchLocation: null,
    featureType: 'job_search',
    source: 'guardian_search',
});
assert(cards.length === 1, 'one search card parsed');
assert(cards[0].jobId === '10176064', 'card job id');
assert(cards[0].title === 'Clerk to Governors', 'card title');
assert(cards[0].company === 'ARK SCHOOLS', 'card employer');
assert(cards[0].salaryMin === 14678 && cards[0].salaryMax === 16054, 'card salary range');
assert(cards[0].salaryCurrency === 'GBP' && cards[0].salaryPeriod === 'YEAR', 'card salary meta');
assert(cards[0].jobUrl === 'https://jobs.theguardian.com/job/10176064/clerk-to-governors/', 'card url');
assert(hasNextPage(SEARCH_HTML, 1) === true, 'next page default');

const full = parseJobPage(DETAIL_HTML, 'https://jobs.theguardian.com/job/10176064/clerk-to-governors/', '10176064');
assert(full.detailsFetched === true, 'detail flag');
assert(full.descriptionText === 'Full description here.', 'detail description');
assert(full.employmentType !== null, 'detail employment type');

const n = normalizeJobUrl('https://jobs.theguardian.com/job/10176064/clerk-to-governors/?TrackID=8');
assert(n.jobId === '10176064', 'url normalizer');

const norm = normalizeInput({ enableCompanyJobs: true, companyNames: [] });
let threw = false;
try {
    validateInput(norm);
} catch {
    threw = true;
}
assert(threw, 'company validation throws on empty names');

console.log('smokeTest passed');
