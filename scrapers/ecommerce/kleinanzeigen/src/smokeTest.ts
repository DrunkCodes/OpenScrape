/**
 * Local input validator — checks record shapes without touching the network.
 * Run: node ./node_modules/tsx/dist/cli.mjs src/smokeTest.ts
 */
import { readFileSync, existsSync } from 'node:fs';

interface Row {
    featureType: string;
    scrapedAt: string;
    url: string;
    [k: string]: unknown;
}

const REQUIRED_CORE = ['featureType', 'scrapedAt', 'url', 'item_id', 'item_url', 'title'] as const;
const FEATURE_TYPES = new Set([
    'listing_search', 'listing_details', 'closet_listings',
    'seller_profile', 'sold_history', 'scrape_by_url',
]);

function fail(msg: string): never {
    console.error(`[FAIL] ${msg}`);
    process.exit(1);
}

const path = process.argv[2] ?? 'output/local_results.jsonl';
if (!existsSync(path)) fail(`missing ${path}`);

const lines = readFileSync(path, 'utf-8').split(/\r?\n/).filter(Boolean);
if (!lines.length) fail('output file is empty');

let ok = 0;
const featureCounts = new Map<string, number>();
let enriched = 0;

for (const [i, line] of lines.entries()) {
    let row: Row;
    try {
        row = JSON.parse(line) as Row;
    } catch {
        fail(`line ${i + 1}: invalid JSON`);
    }
    for (const field of REQUIRED_CORE) {
        if (row[field] === undefined) fail(`line ${i + 1}: missing core field ${field}`);
    }
    if (!FEATURE_TYPES.has(row.featureType)) {
        fail(`line ${i + 1}: unknown featureType ${row.featureType}`);
    }
    if (!/^https:\/\/(www\.)?kleinanzeigen\.de\//.test(row.url as string)) {
        fail(`line ${i + 1}: url is not a marketplace URL`);
    }
    if (typeof row.scrapedAt !== 'string' || Number.isNaN(Date.parse(row.scrapedAt))) {
        fail(`line ${i + 1}: scrapedAt is not ISO`);
    }
    if (row.detailsFetched === true) enriched += 1;
    featureCounts.set(row.featureType, (featureCounts.get(row.featureType) ?? 0) + 1);
    ok += 1;
}

console.log(`[PASS] ${ok} row(s) validated from ${path}`);
for (const [feature, n] of featureCounts) console.log(`  ${feature}: ${n}`);
if (enriched > 0) console.log(`  enriched rows: ${enriched}`);
