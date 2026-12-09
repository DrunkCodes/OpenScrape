/**
 * Local development entry — reads local.input.json, persists cursors + output under output/.
 */

import { readFileSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config as loadEnv } from 'dotenv';
import { createApiClient } from './clients/apiClient.js';
import { runActor } from './runner.js';
import type { CursorBackend, CursorMap } from './cursor.js';
import type { ActorInput, DatasetRecord } from './types.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '..');

loadEnv({ path: join(root, '.env') });

const inputPath = join(root, 'local.input.json');
const input = JSON.parse(readFileSync(inputPath, 'utf8')) as ActorInput;

const outDir = join(root, 'output');
mkdirSync(outDir, { recursive: true });
const cursorPath = join(outDir, 'cursors.json');

const cursorBackend: CursorBackend = {
    load: async () => (existsSync(cursorPath) ? (JSON.parse(readFileSync(cursorPath, 'utf8')) as CursorMap) : null),
    save: async (map) => writeFileSync(cursorPath, JSON.stringify(map, null, 2), 'utf8'),
};

const client = createApiClient({
    maxRetries: input.maxRetries ?? 5,
    baseDelayMs: input.retryBaseDelayMs ?? 2_000,
    maxDelayMs: input.retryMaxDelayMs ?? 30_000,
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
        info: (msg) => console.log(`[info] ${msg}`),
        warning: (msg) => console.warn(`[warn] ${msg}`),
        error: (msg) => console.error(`[error] ${msg}`),
    },
    cursorBackend,
);

writeFileSync(join(outDir, 'local_results.json'), JSON.stringify({ summary, records }, null, 2), 'utf8');

console.log(`Wrote ${records.length} records to output/local_results.json`);
