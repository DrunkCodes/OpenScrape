/**
 * Local development entry — reads local.input.json, writes output/local_results.json.
 */

import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { config as loadEnv } from 'dotenv';
import { runActor } from './runner.js';
import type { ActionResult, ActorInput } from './types.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '..');

loadEnv({ path: join(root, '.env') });

const inputPath = join(root, 'local.input.json');
const input = JSON.parse(readFileSync(inputPath, 'utf8')) as ActorInput;

const records: ActionResult[] = [];

const summary = await runActor(
    input,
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
writeFileSync(join(outDir, 'local_results.json'), JSON.stringify({ summary, records }, null, 2), 'utf8');

console.log(`Wrote ${records.length} records to output/local_results.json`);
