/**
 * Offline smoke checks for the Job Bank parsers.
 * Run: node ./node_modules/tsx/dist/cli.mjs src/smokeTest.ts
 */
import { parseSearchPage, parseJobPage, hasNextPage } from './utils/jobBankParsers.js';
import { normalizeJobUrl } from './utils/jobBankClient.js';
import { normalizeInput } from './normalizeInput.js';
import { validateInput } from './runner.js';

const SEARCH_HTML = `<div id="ajaxupdateform:result_block" class="results-jobs">
<article id="article-50395604" class="action-buttons"><a href="/jobsearch/jobposting/50395604;jsessionid=ABC123.jobsearch74?source=searchresults" class="resultJobItem">
<h3 class="title">
<span class="flag"><span class="telework">On site</span><span class="appmethod">Direct Apply</span><span class="postedonJB">Posted on Job Bank</span></span>
<span class="noctitle"> cook </span>
</h3>
<ul class="list-unstyled">
<li class="date">September 30, 2026</li>
<li class="business">WOWO ASIAN HOMESTYLE COOKING</li>
<li class="location"><span class="fas fa-map-marker-alt"></span> <span class="wb-inv">Location</span> Corner Brook (NL)</li>
<li class="salary"><span class="fa fa-dollar"></span> Salary $16.35 hourly</li>
<li class="source"><span class="wb-inv">Job number:</span><span class="fa fa-hashtag"></span> 3684947</li>
</ul></a></article>
<article id="article-50436583" class="action-buttons"><a href="/jobsearch/jobposting/50436583;jsessionid=ABC123.jobsearch74?source=searchresults" class="resultJobItem">
<h3 class="title">
<span class="flag"><span class="new">New</span><span class="telework">On site</span></span>
<span class="noctitle"> cook </span>
</h3>
<ul class="list-unstyled">
<li class="date">October 06, 2026</li>
<li class="business">Mikes La Malbaie</li>
<li class="location"><span class="wb-inv">Location</span> La Malbaie (QC)</li>
<li class="salary">Salary $16.60 to $22.00 hourly (to be negotiated)</li>
<li class="source"><span class="wb-inv">Job number:</span> 3688572</li>
</ul></a></article>
</div>
<a href="/jobsearch/jobsearch?searchstring=cook&amp;page=2&amp;sort=M">2</a>`;

const DETAIL_HTML = `<html><head><title>cook - Job Posting | Job Bank</title></head><body>
<div vocab="http://schema.org/" typeof="JobPosting">
<div class="title-header"><h1 class="title"><span property="title">cook</span></h1>
<p class="date-business"><span property="datePosted" class="date"> Posted on September 30, 2026 </span><span> by </span>
<span class="business"><span property="hiringOrganization" typeof="Organization"><span property="name"><a>WOWO ASIAN HOMESTYLE COOKING</a></span></span></span></p></div>
<ul class="job-posting-brief">
<li><span property="joblocation" typeof="Place"><span class="city" property="address" typeof="PostalAddress"><span property="streetAddress">93 West Street</span><span property="addressLocality">Corner Brook</span>, <span property="addressRegion">NL</span><span property="postalCode">A2H 2Y6</span></span></span></li>
<li><span property="baseSalary" typeof="MonetaryAmount"><span property="value" typeof="QuantitativeValue"><span property="currency" content="CAD">$</span><span property="minValue" content="16.35">16.35</span><span property="unitText">HOUR</span> hourly</span></span> / <span property="workHours"> 30 to 40 hours per week</span></li>
<li><span property="employmentType">Permanent employment<span>Full time</span></span></li>
<li><span property="specialCommitments">Morning, Day, Evening, Night, Weekend</span></li>
<li><span class="fa fa-calendar"></span> <span>Starts as soon as possible</span></li>
<li><span class="fa fa-user"></span> <span>5 vacancies</span></li>
</ul>
<a><span class="noc-title">cook</span> <span class="noc-no">NOC 63200</span></a>
<div property="description"><p>Full description here.</p><p>Second paragraph.</p></div>
</div></body></html>`;

function assert(cond: boolean, msg: string): void {
    if (!cond) throw new Error(`smoke failed: ${msg}`);
    console.log(`ok: ${msg}`);
}

const cards = parseSearchPage(SEARCH_HTML, {
    searchQuery: 'cook',
    searchLocation: null,
    featureType: 'job_search',
    source: 'jobbank_search',
});
assert(cards.length === 2, 'two search cards parsed');
assert(cards[0].jobId === '50395604', 'card job id');
assert(cards[0].title === 'cook', 'card title');
assert(cards[0].company === 'WOWO ASIAN HOMESTYLE COOKING', 'card employer');
assert(cards[0].location === 'Corner Brook (NL)', 'card location');
assert(cards[0].salaryMin === 16.35 && cards[0].salaryMax === 16.35, 'card salary single');
assert(cards[0].salaryCurrency === 'CAD' && cards[0].salaryPeriod === 'HOUR', 'card salary meta');
assert(cards[0].jobNumber === '3684947', 'card job number');
assert(cards[0].jobUrl === 'https://www.jobbank.gc.ca/jobsearch/jobposting/50395604', 'card url');
assert(cards[0].postedAt !== null && cards[0].postedAt.startsWith('2026-09-'), 'card posted date');
assert(cards[1].salaryMin === 16.6 && cards[1].salaryMax === 22, 'card salary range');
assert(hasNextPage(SEARCH_HTML, 1) === true, 'next page detected');
assert(hasNextPage(SEARCH_HTML, 5) === false, 'no phantom next page');

const full = parseJobPage(DETAIL_HTML, 'https://www.jobbank.gc.ca/jobsearch/jobposting/50395604', '50395604');
assert(full.detailsFetched === true, 'detail flag');
assert(full.title === 'cook', 'detail title');
assert(full.company === 'WOWO ASIAN HOMESTYLE COOKING', 'detail employer');
assert(full.descriptionText?.includes('Full description here.') === true, 'detail description');
assert(full.employmentType !== null, 'detail employment type');
assert(full.workHours === '30 to 40 hours per week', 'detail hours');
assert(full.nocCode === '63200', 'detail noc code');
assert(full.nocTitle === 'cook', 'detail noc title');
assert(full.vacancies === '5 vacancies', 'detail vacancies');
assert(full.address?.includes('93 West Street') === true, 'detail address');

const n = normalizeJobUrl('https://www.jobbank.gc.ca/jobsearch/jobposting/50395604;jsessionid=ABC?source=searchresults');
assert(n.jobId === '50395604', 'url normalizer');

const norm = normalizeInput({ enableCompanyJobs: true, companyNames: [] });
let threw = false;
try {
    validateInput(norm);
} catch {
    threw = true;
}
assert(threw, 'company validation throws on empty names');

console.log('smokeTest passed');
