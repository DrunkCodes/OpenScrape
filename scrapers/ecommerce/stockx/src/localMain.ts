/**
 * Local testing entry point.
 * Run: npm run start:local
 * Reads local.input.json and proxy settings from .env (never committed).
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runActor } from './runner.js';
import type { ActorInput, DatasetRecord } from './types.js';
import { StockXClient } from './utils/stockxClient.js';
import { buildProxyUrl, describeProxyRouting, readProxyEnv } from './utils/proxy.js';

const PROJECT_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const DEFAULT_INPUT = resolve(PROJECT_ROOT, 'local.input.json');

function loadDotenv(): void {
    const envPath = resolve(PROJECT_ROOT, '.env');
    if (!existsSync(envPath)) return;
    for (const line of readFileSync(envPath, 'utf-8').split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#') || !trimmed.includes('=')) continue;
        const eqIndex = trimmed.indexOf('=');
        const key = trimmed.slice(0, eqIndex).trim();
        const value = trimmed.slice(eqIndex + 1).trim().replace(/^['"]|['"]$/g, '');
        process.env[key] ??= value;
    }
}

function loadInput(path: string): ActorInput {
    if (!existsSync(path)) {
        throw new Error(`Missing ${path}. Create local.input.json from the project template.`);
    }
    return JSON.parse(readFileSync(path, 'utf-8')) as ActorInput;
}

async function main(): Promise<number> {
    loadDotenv();

    const inputPath = process.env.LOCAL_INPUT ?? DEFAULT_INPUT;
    const input = loadInput(inputPath);

    const config = readProxyEnv();
    if (config) {
        config.country = (process.env.PROXY_COUNTRY ?? 'us').toLowerCase();
        console.log(describeProxyRouting(config));
    } else {
        console.warn('Proxy not configured — running with default connection');
    }

    const client = new StockXClient({
        // One stable egress identity per catalog session.
        getProxyUrl: async () =>
            config ? buildProxyUrl(config, `local${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`) : undefined,
        log: (message) => console.log(message),
    });

    const outputFile = resolve(PROJECT_ROOT, 'output/local_results.jsonl');
    mkdirSync(dirname(outputFile), { recursive: true });
    writeFileSync(outputFile, '', 'utf-8');
    let savedCount = 0;

    let summary;
    try {
        summary = await runActor(
            input,
            client,
            // Stream to disk one row at a time (local runs always continue)
            async (record: DatasetRecord) => {
                appendFileSync(outputFile, `${JSON.stringify(record)}\n`, 'utf-8');
                savedCount += 1;
                return true;
            },
            {
                info: (message) => console.log(`[INFO] ${message}`),
                warning: (message) => console.warn(`[WARN] ${message}`),
                error: (message) => console.error(`[ERROR] ${message}`),
            },
        );
    } finally {
        await client.close();
    }

    console.log(`Saved ${savedCount} result(s) to output/local_results.jsonl`);
    console.log(`Paywall summary: ${JSON.stringify(summary.paywall)}`);
    if (summary.paywall?.blocked) console.log('Free-tier block mode active (set via platform env vars)');
    if (summary.paywall?.limited) console.log('Free-tier cap applied (set via platform env vars)');
    if (summary.spendingLimitReached) console.log('Spending limit reached during run');
    return 0;
}

main()
    .then((code) => process.exit(code))
    .catch((error) => {
        // Never print raw errors — they can contain connection details.
        console.error(`[ERROR] Run failed: ${error instanceof Error ? error.message : 'unknown error'}`);
        process.exit(1);
    });
