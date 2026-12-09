/**
 * Local development entry — reads local.input.json, writes output/local_results.json.
 *
 * With no platform pay-status variables set, the free-tier gate stays off.
 * Set APIFY_USER_IS_PAYING / APIFY_USER_PRICING_TIER (in .env or the shell) to
 * simulate a free or paid account.
 *
 *   npm run start:local
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config as loadEnv } from 'dotenv';
import { runActor } from './runner.js';
import type { ActorInput, DatasetRecord } from './types.js';
import { ListingClient } from './utils/listingClient.js';
import { describeRouting, readProxyEnv } from './utils/proxy.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');

loadEnv({ path: join(root, '.env') });

const inputPath = join(root, 'local.input.json');
const input = JSON.parse(readFileSync(inputPath, 'utf8')) as ActorInput;

const proxyConfig = readProxyEnv();
console.log(proxyConfig ? describeRouting(proxyConfig) : 'No connection pool configured.');

const client = new ListingClient({
    proxyConfig,
    log: {
        info: (message) => console.log(`[info] ${message}`),
        warning: (message) => console.warn(`[warn] ${message}`),
        error: (message) => console.error(`[error] ${message}`),
    },
});

const records: DatasetRecord[] = [];

const summary = await runActor(
    input,
    client,
    async (record) => {
        records.push(record);
        return true;
    },
    {
        info: (message) => console.log(`[info] ${message}`),
        warning: (message) => console.warn(`[warn] ${message}`),
        error: (message) => console.error(`[error] ${message}`),
    },
);

await client.close();

const outDir = join(root, 'output');
mkdirSync(outDir, { recursive: true });
writeFileSync(
    join(outDir, 'local_results.json'),
    JSON.stringify({ summary, records }, null, 2),
    'utf8',
);

console.log(
    `[summary] exported=${summary.listingsExported} leads=${summary.leadDetailsFound} ` +
        `missing=${summary.leadDetailsMissing} spendingLimitReached=${summary.spendingLimitReached} ` +
        `paywall=${JSON.stringify(summary.paywall)}`,
);
console.log(`Wrote ${records.length} record(s) to output/local_results.json`);
