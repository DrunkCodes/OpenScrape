/**
 * Local development entry — reads local.input.json, writes output/local_results.json.
 * State persists to storage/monitor-state.json so you can test incremental runs
 * across repeated `npm run start:local` invocations.
 */

import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config as loadEnv } from 'dotenv';
import { createApiClient } from './clients/apiClient.js';
import { runActor } from './runner.js';
import { createFileStateStore } from './state/monitorState.js';
import type { ActorInput, DatasetRecord } from './types.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '..');

loadEnv({ path: join(root, '.env') });

const inputPath = join(root, 'local.input.json');
const input = JSON.parse(readFileSync(inputPath, 'utf8')) as ActorInput;

const client = createApiClient({
    maxRetries: input.maxRetries ?? 5,
    baseDelayMs: input.retryBaseDelayMs ?? 2_000,
    maxDelayMs: input.retryMaxDelayMs ?? 30_000,
});

const stateFile = join(root, 'storage', 'monitor-state.json');
const records: DatasetRecord[] = [];

const summary = await runActor(
    input,
    client,
    (stateKey) => createFileStateStore(stateFile, stateKey),
    async (record) => {
        records.push(record);
        return true;
    },
    {
        info: (msg) => console.log(`[info] ${msg}`),
        warning: (msg) => console.warn(`[warn] ${msg}`),
        error: (msg) => console.error(`[error] ${msg}`),
    },
);

const outDir = join(root, 'output');
mkdirSync(outDir, { recursive: true });
writeFileSync(
    join(outDir, 'local_results.json'),
    JSON.stringify({ summary, records }, null, 2),
    'utf8',
);

console.log(
    `Wrote ${records.length} records to output/local_results.json ` +
        `(${summary.totalNew} new). State saved to storage/monitor-state.json.`,
);
