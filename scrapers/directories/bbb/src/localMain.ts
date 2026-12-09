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
import { BbbClient } from './utils/bbbClient.js';
import { BbbBrowser } from './utils/bbbBrowser.js';
import { buildRotatingProxyUrls, describeProxyRouting, readProxyEnv } from './utils/proxy.js';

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

    let proxyUrls: string[] = [];
    const config = readProxyEnv();
    if (config) {
        const countryCode = (input.region ?? 'US').toString().toLowerCase();
        config.country = countryCode === 'uk' ? 'gb' : countryCode;
        console.log(describeProxyRouting(config));
        proxyUrls = buildRotatingProxyUrls(config);
        console.log('Connection pool ready');
    } else {
        console.warn('Proxy not configured — running with default connection');
    }

    let proxyIndex = 0;
    const getProxyUrl = async (): Promise<string | undefined> => {
        if (!proxyUrls.length) return undefined;
        const url = proxyUrls[proxyIndex % proxyUrls.length];
        proxyIndex += 1;
        return url;
    };

    const startedAt = Date.now();
    const stamp = (): string => `+${((Date.now() - startedAt) / 1000).toFixed(1)}s`;

    const client = new BbbClient({ getProxyUrl, log: (message) => console.log(`[${stamp()}] ${message}`) });
    const browser = new BbbBrowser({ getProxyUrl, log: (message) => console.log(`[${stamp()}] ${message}`) });

    const outputFile = resolve(PROJECT_ROOT, 'output/local_results.jsonl');
    mkdirSync(dirname(outputFile), { recursive: true });
    writeFileSync(outputFile, '', 'utf-8');
    let savedCount = 0;

    const summary = await runActor(
        input,
        client,
        browser,
        // Stream to disk one row at a time (local runs always continue)
        async (record: DatasetRecord) => {
            appendFileSync(outputFile, `${JSON.stringify(record)}\n`, 'utf-8');
            savedCount += 1;
            return true;
        },
        {
            info: (message) => console.log(`[INFO ${stamp()}] ${message}`),
            warning: (message) => console.warn(`[WARN ${stamp()}] ${message}`),
            error: (message) => console.error(`[ERROR ${stamp()}] ${message}`),
        },
    );

    await browser.close();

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
