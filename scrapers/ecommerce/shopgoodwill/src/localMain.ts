/**
 * Local development entry — reads local.input.json, streams rows to
 * output/local_results.ndjson, and mirrors the platform runner exactly.
 *
 * Connection routing (residential, rotating) is read from env vars only:
 *   PROXY_HOST, PROXY_PORT, PROXY_USERNAME, PROXY_PASSWORD, PROXY_COUNTRY
 * When absent, runs go direct (fine for smoke tests).
 */

import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { config as loadEnv } from 'dotenv';
import type { ActorInput, DatasetRecord } from './types.js';
import { runActor } from './runner.js';
import { SgwClient } from './client/sgwClient.js';
import { buildLocalProxyUrl, describeProxyRouting, readLocalProxyEnv } from './utils/proxy.js';
import { safeErrorMessage } from './utils/safeLog.js';

loadEnv({ path: join(resolve(), '.env') });

const inputPath = process.argv[2] ?? join(resolve(), 'local.input.json');
const input = JSON.parse(readFileSync(inputPath, 'utf8')) as ActorInput;

const outPath = join(resolve(), 'output', 'local_results.ndjson');
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, '', 'utf8');

const localProxy = readLocalProxyEnv();
if (localProxy) {
    console.log(`[info] ${describeProxyRouting(localProxy)}`);
}

const client = new SgwClient({
    // Stable per-seed sessions — a seed keeps the same exit for its lifetime.
    getSessionUrl: localProxy
        ? (seed) => buildLocalProxyUrl(localProxy, `sgw_${seed}`)
        : undefined,
});

const records: DatasetRecord[] = [];

let summary;
try {
    summary = await runActor(
        input,
        client,
        async (record) => {
            records.push(record);
            appendFileSync(outPath, `${JSON.stringify(record)}\n`, 'utf8');
            return true;
        },
        {
            info: (msg) => console.log(`[info] ${msg}`),
            warning: (msg) => console.warn(`[warn] ${msg}`),
            error: (msg) => console.error(`[error] ${msg}`),
        },
    );
} catch (error) {
    console.error(`[error] Run stopped early: ${safeErrorMessage(error)}`);
    process.exit(1);
}

const outSummaryPath = join(resolve(), 'output', 'local_summary.json');
writeFileSync(outSummaryPath, JSON.stringify(summary, null, 2), 'utf8');

console.log(`Wrote ${records.length} record(s) to ${outPath}`);
console.log(`Summary written to ${outSummaryPath}`);

if (summary.paywall.blocked) {
    console.log('[info] This Actor requires a paid Apify plan — no data was exported.');
    process.exit(0);
}
