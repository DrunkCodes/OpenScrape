/**
 * Offline parser smoke test (no network): verifies the search-card and
 * detail parsers against bundled fixtures. Run: npm run smoke
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseJobDetail, parseSearchCards } from './utils/mapping.js';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

function load(name: string): string | null {
    try {
        return readFileSync(resolve(ROOT, name), 'utf-8');
    } catch {
        return null;
    }
}

let failures = 0;
function check(label: string, cond: boolean): void {
    console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}`);
    if (!cond) failures += 1;
}

const resultsHtml = load('scratch_results.html');
if (resultsHtml) {
    const cards = parseSearchCards(resultsHtml, 'gb/en');
    check(`search cards parsed (got ${cards.length})`, cards.length === 20);
    const first = cards[0];
    check('first card has job_id', Boolean(first?.jobId));
    check('first card has title', Boolean(first?.title));
    check('first card has jobUrl', Boolean(first?.jobUrl));
} else {
    console.log('SKIP  search fixture (scratch_results.html not present)');
}

const detailHtml = load('scratch_seo.html');
if (detailHtml) {
    const detail = parseJobDetail(detailHtml, 'gb/en', 'https://www.jobserve.com/gb/en/JobSearch.aspx?jid=A3C06B862BE0587BFF');
    check('detail parsed', Boolean(detail));
    check(`detail has title (${detail?.title ?? 'none'})`, Boolean(detail?.title));
    check(`detail has company (${detail?.company ?? 'none'})`, Boolean(detail?.company));
    check('detail has description', Boolean(detail?.descriptionText && detail.descriptionText.length > 500));
    check('detail has applyUrl', Boolean(detail?.applyUrl));
} else {
    console.log('SKIP  detail fixture (scratch_seo.html not present)');
}

process.exit(failures ? 1 : 0);
