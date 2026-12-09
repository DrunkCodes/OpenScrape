/**
 * Local development entry — reads local.input.json, writes output/local_results.json.
 * Run: npm run start:local
 * Local runs are never gated: the platform pay-status env vars are absent.
 */

import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runActor } from './runner.js';
import type { ActorInput, DatasetRecord } from './types.js';
import { FindLawClient } from './utils/findlawClient.js';
import { buildProxyUrl, describeProxyRouting, nextSessionId, readProxyEnv } from './utils/proxy.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '..');

function loadDotenv(): void {
    const envPath = resolve(root, '.env');
    let raw: string;
    try {
        raw = readFileSync(envPath, 'utf-8');
    } catch {
        return;
    }
    for (const line of raw.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#') || !trimmed.includes('=')) continue;
        const eqIndex = trimmed.indexOf('=');
        const key = trimmed.slice(0, eqIndex).trim();
        const value = trimmed.slice(eqIndex + 1).trim().replace(/^['"]|['"]$/g, '');
        process.env[key] ??= value;
    }
}

function loadInput(path: string): ActorInput {
    try {
        return JSON.parse(readFileSync(path, 'utf8')) as ActorInput;
    } catch {
        // No local.input.json — run a tiny default sample.
        return {
            enableSearchLawyers: true,
            searchPracticeAreas: ['personal injury'],
            searchStates: ['New York'],
            maxItems: 5,
        };
    }
}

async function main(): Promise<void> {
    loadDotenv();

    const inputPath = process.env.LOCAL_INPUT ?? join(root, 'local.input.json');
    const input = loadInput(inputPath);

    const proxyConfig = readProxyEnv();
    if (proxyConfig) {
        console.log(describeProxyRouting(proxyConfig));
    } else {
        console.warn('No proxy configured — results may be limited');
    }

    const client = new FindLawClient({
        getProxyUrl: () =>
            proxyConfig ? buildProxyUrl(proxyConfig, nextSessionId()) : undefined,
        // A site visit names its session so every page of that visit reuses one exit.
        getProxyUrlForSession: (sessionId) =>
            proxyConfig ? buildProxyUrl(proxyConfig, sessionId) : undefined,
        poolSize: proxyConfig?.poolSize ?? 8,
        delayBetweenRequestsMs: 1500,
        log: (msg) => console.log(msg),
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
    );

    const outDir = join(root, 'output');
    mkdirSync(outDir, { recursive: true });
    writeFileSync(
        join(outDir, 'local_results.json'),
        JSON.stringify({ summary, records }, null, 2),
        'utf8',
    );

    console.log(`Wrote ${records.length} records to output/local_results.json`);
}

main().catch((err) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
});
