/**
 * Quick live smoke test: one directory page + one company profile.
 * Run: npm run smoke
 * Uses the local proxy env when present, direct connection otherwise.
 */
import { BrownbookClient } from './utils/brownbookClient.js';
import { mapSearchRow, mapDetail } from './utils/parse.js';
import { buildRotatingProxyUrl, readProxyEnv } from './utils/proxy.js';

const envProxy = readProxyEnv();
const client = new BrownbookClient({
    getProxyUrl: () => (envProxy ? buildRotatingProxyUrl(envProxy) : undefined),
    rotatingProxyUrl: () => (envProxy ? buildRotatingProxyUrl(envProxy) : undefined),
    delayBetweenRequestsMs: 300,
    log: (m) => console.log(`[INFO] ${m}`),
});

const started = Date.now();
const page = await client.fetchSearchPage({ keyword: 'plumber', countryCode: 'us', city: 'New York', page: 1 });
console.log(`search: ${page.rows.length} rows (total ${page.total}, pages ${page.pages})`);
const first = page.rows[0];
if (!first) throw new Error('No rows returned');
const rec = mapSearchRow(first, { keyword: 'plumber', location: 'New York', country: 'United States' }, 'search');
console.log(`first: ${rec?.name} | ${rec?.profileUrl} | ${rec?.phone} | ${rec?.website}`);
if (rec?.profileId) {
    const detail = await client.fetchDetail(rec.profileId);
    console.log(`detail: ${detail ? 'ok' : 'missing'}`);
    if (detail) {
        const patch = mapDetail(detail);
        console.log(`detail keys: ${Object.keys(patch).join(',')}`);
    }
}
console.log(`smoke done in ${((Date.now() - started) / 1000).toFixed(1)}s`);
console.log(client.formatTrafficReport());
