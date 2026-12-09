/**
 * Offline smoke test: validates parsing + input handling without network.
 * Run: npm run test:smoke
 */
import { normalizeInput } from './normalizeInput.js';
import { validateInput } from './runner.js';
import { parseBusinessPage, parseSearchListing } from './utils/parse.js';
import { searchUrl } from './utils/slugs.js';
import type { BusinessRecord } from './types.js';

function assert(condition: boolean, message: string): void {
    if (!condition) {
        console.error(`FAIL: ${message}`);
        process.exitCode = 1;
    } else {
        console.log(`ok: ${message}`);
    }
}

const SEARCH_HTML = `
<html><head><title>Plumbers in Bristol | Thomson Local</title></head><body>
<div class="totalResults">241 Results found</div>
<li class="listing clearFix" data-listing-type="paid" data-pvd-c="3294904">
  <ul class="listingHeader">
    <li class="listingHeadLink infoLink"><a href="/search/plumbers/bristol-avon/lloyd-s-plumbing/3294904/07968577251">More Info</a></li>
    <li class="listingHeadLink website"><a rel="nofollow" itemprop="sameAs" href="https://www.lloyds-plumbing.com/">Website</a></li>
  </ul>
  <div class="listContentWrapper"><div class="listingDetailsCont"><div class="details">
    <a class="name" href="/search/plumbers/bristol-avon/lloyd-s-plumbing/3294904/07968577251"><h2 class="businessName" itemprop="name">Lloyd's Plumbing</h2></a>
    <div class="address">Local Plumbers in Bristol, Avon</div>
    <a href="tel:07968577251" class="phoneCont" itemprop="telephone">07968 577251</a>
    <div class="address clearFix" itemprop="address"><span itemprop="streetAddress">49 Benjamin Street</span><span itemprop="addressLocality">Bradford-on-Avon</span><span itemprop="postalCode">BA151FW</span></div>
  </div></div></div>
</li>
</body></html>`;

const DETAIL_HTML = `
<html><head><title>Lloyd's Plumbing - Plumbers - 07968 577251 - Bradford-on-Avon | thomsonlocal</title></head><body>
<h1>Lloyd's Plumbing</h1>
<div itemprop="description">Family-run plumbing business serving Bristol for 20 years.</div>
<div itemprop="address"><span itemprop="streetAddress">49 Benjamin Street</span><span itemprop="addressLocality">Bradford-on-Avon</span><span itemprop="postalCode">BA15 1FW</span></div>
<a href="tel:07968577251">Call</a>
</body></html>`;

const rows = parseSearchListing(SEARCH_HTML, { keyword: 'plumbers', location: 'Bristol', taskIndex: 0, taskLabel: 'plumbers | Bristol' });
assert(rows.length === 1, 'search page parses one listing');
assert(rows[0].name === "Lloyd's Plumbing", 'business name parsed');
assert(rows[0].businessId === '3294904', 'business id parsed');
assert(rows[0].phone === '+447968577251', 'phone normalized to +44');
assert(rows[0].website === 'https://www.lloyds-plumbing.com/', 'website parsed');
assert(rows[0].streetAddress === '49 Benjamin Street', 'street parsed');

const base = rows[0] as BusinessRecord;
const detail = parseBusinessPage(DETAIL_HTML, base, { maxReviews: 3 });
assert((detail.description ?? '').includes('Family-run'), 'detail description parsed');
assert(detail.businessDetails === true, 'detail flag set');

assert(searchUrl('plumbers', 'bristol', 1) === 'https://www.thomsonlocal.com/search/plumbers/bristol', 'page-1 search url');
assert(searchUrl('plumbers', 'bristol', 2) === 'https://www.thomsonlocal.com/search/plumbers/bristol?page=2', 'page-2 search url');

const input = normalizeInput({ enableSearch: true, searchTasks: [{ keyword: 'plumbers', location: 'Bristol', maxResults: 10 }] });
assert(input.searchTasks.length === 1, 'task normalized');
validateInput(input);
console.log('smoke test complete');
