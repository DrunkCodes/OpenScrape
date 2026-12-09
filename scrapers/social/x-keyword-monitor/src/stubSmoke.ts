/**
 * Stub smoke test — verifies both run modes with X_DATA_API_STUB=1.
 * Exit 0 on success, 1 on failure.
 */

import type { ActorInput, DatasetRecord } from './types.js';

process.env.X_DATA_API_STUB = '1';
process.env.X_DATA_API_KEY = process.env.X_DATA_API_KEY ?? 'stub';

const { createApiClient } = await import('./clients/apiClient.js');
const { runActor } = await import('./runner.js');
const { createMemoryStateStore } = await import('./state/monitorState.js');

const makeClient = () =>
    createApiClient({ maxRetries: 2, baseDelayMs: 50, maxDelayMs: 200 });

const logger = {
    info: (msg: string) => console.log(`[info] ${msg}`),
    warning: (msg: string) => console.warn(`[warn] ${msg}`),
    error: (msg: string) => console.error(`[error] ${msg}`),
};

let failed = false;
const fail = (msg: string) => {
    console.error(`FAIL: ${msg}`);
    failed = true;
};

// ---- Latest mode: always returns tweets, never touches state ----
const latestInput: ActorInput = {
    keywords: ['ai agents'],
    runMode: 'latest',
    maxNewPerQuery: 100,
    maxItems: 200,
};

const latestRecords: DatasetRecord[] = [];
const latestRun = await runActor(
    latestInput,
    makeClient(),
    () => createMemoryStateStore(),
    async (r) => {
        latestRecords.push(r);
        return true;
    },
    logger,
);

if (latestRun.errors.length) fail(`latest mode errors: ${JSON.stringify(latestRun.errors)}`);
if (latestRun.runMode !== 'latest') fail('latest run did not report runMode=latest');
if (latestRun.stateKey !== null) fail('latest run should not use a state key');
if (latestRun.totalNew <= 0) fail('latest mode returned 0 tweets');

// ---- Incremental mode: run twice with shared state ----
const incrementalInput: ActorInput = {
    keywords: ['ai agents', '#ai', '$tsla'],
    mentions: ['@openai'],
    runMode: 'incremental',
    maxNewPerQuery: 0,
    maxItems: 200,
};

const store = createMemoryStateStore();
const stateStoreFactory = () => store;

const run1Records: DatasetRecord[] = [];
const run1 = await runActor(
    incrementalInput,
    makeClient(),
    stateStoreFactory,
    async (r) => {
        run1Records.push(r);
        return true;
    },
    logger,
);

if (run1.errors.length) fail(`incremental run #1 errors: ${JSON.stringify(run1.errors)}`);
if (run1.totalNew <= 0) fail('incremental run #1 returned 0 tweets (expected backfill)');

const run2 = await runActor(
    incrementalInput,
    makeClient(),
    stateStoreFactory,
    async () => true,
    logger,
);

if (run2.errors.length) fail(`incremental run #2 errors: ${JSON.stringify(run2.errors)}`);
if (run2.totalNew !== 0) {
    fail(`incremental run #2 returned ${run2.totalNew} tweets (expected 0)`);
}

if (failed) {
    console.error('Stub smoke FAILED.');
    process.exit(1);
}

console.log(
    `Stub smoke PASSED — latest=${latestRun.totalNew} tweet(s); incremental run1=${run1.totalNew}, run2=0.`,
);
process.exit(0);
