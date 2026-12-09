/**
 * Local testing entry point.
 * Run: npm run start:local
 *
 * Simulate platform runs locally:
 *   APIFY_USER_IS_PAYING=false npm run start:local   → free tier (capped)
 *   APIFY_USER_IS_PAYING=true  npm run start:local   → paying (uncapped)
 *   (neither set)                                   → local dev (uncapped)
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runActor } from './runner.js';
import type { ActorInput, DatasetRecord } from './types.js';
import { GrailedClient } from './utils/grailedClient.js';
import { buildRotatingProxyUrls, describeProxyRouting, readProxyEnv } from './utils/proxy.js';

const PROJECT_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const DEFAULT_INPUT = resolve(PROJECT_ROOT, 'local.input.json');

function loadDotenv(): void {
    const envPath = resolve(PROJECT_ROOT, '.env');
    if (!existsSync(envPath)) return;
    for (const line of readFileSync(envPath, 'utf-8').split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('[') || !trimmed.includes('=')) continue;
        const eqIndex = trimmed.indexOf('=');
        const key = trimmed.slice(0, eqIndex).trim();
        const value = trimmed.slice(eqIndex + 1).trim().replace(/^['"]|['"]$/g, '');
        process.env[key] ??= value;
    }
}

function loadInput(path: string): ActorInput {
    if (!existsSync(path)) {
        throw new Error(`Missing ${path}. Create local.input.json (see local.input.example.json).`);
    }
    return JSON.parse(readFileSync(path, 'utf-8')) as ActorInput;
}

async function main(): Promise<number> {
    loadDotenv();

    const inputPath = process.env.LOCAL_INPUT ?? DEFAULT_INPUT;
    const input = loadInput(inputPath);

    // ── Local proxy pool (credentials stay in .env, never logged) ────────────
    let proxyUrls: string[] = [];
    const config = readProxyEnv();
    if (config) {
        console.log(describeProxyRouting(config));
        proxyUrls = buildRotatingProxyUrls(config);
        console.log(`Connection pool ready (${proxyUrls.length} session(s))`);
    } else {
        console.warn('Proxy not configured — running with default connection');
    }

    let proxyIndex = 0;
    const getProxyUrl = (): string | undefined => {
        if (!proxyUrls.length) return undefined;
        const url = proxyUrls[proxyIndex % proxyUrls.length];
        proxyIndex += 1;
        return url;
    };

    const client = new GrailedClient({ getProxyUrl, log: (message) => console.log(message) });

    // ── Streaming output: one JSON object per line, flushed as it lands ──────
    const outputPath = resolve(PROJECT_ROOT, process.env.LOCAL_OUTPUT ?? 'output/local_results.jsonl');
    mkdirSync(dirname(outputPath), { recursive: true });
    writeFileSync(outputPath, '', 'utf-8');
    let savedCount = 0;

    const result = await runActor(
        input,
        client,
        async (record: DatasetRecord) => {
            // Stream to disk row-by-row — constant memory even for huge runs
            appendFileSync(outputPath, `${JSON.stringify(record)}\n`, 'utf-8');
            savedCount += 1;
            return true;
        },
        {
            info: (message) => console.log(`[INFO] ${message}`),
            warning: (message) => console.warn(`[WARN] ${message}`),
            error: (message) => console.error(`[ERROR] ${message}`),
        },
    );

    console.log(`Saved ${savedCount} result(s) to ${outputPath}`);
    console.log(
        `Paywall: detected=${result.paywall.detected} isPaying=${result.paywall.isPaying} `
        + `tier=${result.paywall.pricingTier ?? 'n/a'} limited=${result.paywall.limited} `
        + `blocked=${result.paywall.blocked}`,
    );
    console.log(`Feature counts: ${JSON.stringify(result.featureCounts)}`);
    if (result.spendingLimitReached) console.log('Spending limit reached during run');
    return 0;
}

main()
    .then((code) => process.exit(code))
    .catch((error) => {
        console.error('Run failed:', error instanceof Error ? error.message : error);
        process.exit(1);
    });
