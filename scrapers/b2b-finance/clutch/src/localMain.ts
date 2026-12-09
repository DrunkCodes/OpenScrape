/**
 * Local testing entry point.
 * Run: npm run start:local
 * Reads .env (DataImpulse and proxy settings, free-tier settings) and local.input.json.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runActor } from './runner.js';
import type { ActorInput, DatasetRecord } from './types.js';
import { ClutchClient } from './utils/clutchClient.js';
import {
    buildFreshProxyUrl,
    buildRotatingProxyUrls,
    buildRotatingProxyUrl,
    describeProxyRouting,
    readProxyEnv,
} from './utils/proxy.js';
import { applyFreeTier } from './utils/paywall.js';
import { normalizeInput } from './normalizeInput.js';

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
        const value = trimmed
            .slice(eqIndex + 1)
            .trim()
            .replace(/^['"]|['"]$/g, '');
        process.env[key] ??= value;
    }
}

function loadInput(path: string): ActorInput {
    if (!existsSync(path)) {
        throw new Error(`Missing ${path}. Create it from local.input.example.json.`);
    }
    return JSON.parse(readFileSync(path, 'utf-8')) as ActorInput;
}

async function main(): Promise<number> {
    loadDotenv();

    const inputPath = process.env.LOCAL_INPUT ?? DEFAULT_INPUT;
    const rawInput = loadInput(inputPath);
    const input = normalizeInput(rawInput);

    // Simulate the platform paywall locally via APIFY_USER_IS_PAYING / APIFY_USER_PRICING_TIER.
    const paywall = applyFreeTier(input.maxItems);
    if (paywall.detected && paywall.isPaying) {
        console.log('Paying user — full output.');
    } else if (paywall.blocked) {
        console.warn('Free tier (block mode) — no results would be exported on the platform.');
        return 0;
    } else if (paywall.limited) {
        console.warn(`Free tier active — results would be capped at ${paywall.freeTierMaxItems}.`);
    }

    let proxyUrls: string[] = [];
    const envProxy = readProxyEnv();
    if (envProxy) {
        console.log(describeProxyRouting(envProxy));
        proxyUrls = buildRotatingProxyUrls(envProxy);
    } else {
        console.warn('No proxy configured (DATAIMPULSE_USER / PROXY_URL not set) — running without proxy');
    }

    let proxyIndex = 0;
    const getProxyUrl = (): string | undefined => {
        if (!proxyUrls.length) return undefined;
        const url = proxyUrls[proxyIndex % proxyUrls.length];
        proxyIndex += 1;
        return url;
    };

    const client = new ClutchClient({
        getProxyUrl,
        freshProxyUrl: () => (envProxy ? buildFreshProxyUrl(envProxy) : undefined),
        rotatingProxyUrl: () => (envProxy ? buildRotatingProxyUrl(envProxy) : undefined),
        // Mirror the platform routing: third-party sites take the cheap route.
        siteProxyUrl: () => undefined,
        delayBetweenRequestsMs: 250,
        log: (message) => console.log(`[INFO] ${message}`),
    });

    const outputFile = resolve(PROJECT_ROOT, process.env.LOCAL_OUTPUT ?? 'output/local_results.ndjson');
    mkdirSync(dirname(outputFile), { recursive: true });
    writeFileSync(outputFile, '', 'utf-8');
    let savedCount = 0;

    const summary = await runActor(
        rawInput,
        client,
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

    console.log(
        `Saved ${savedCount} result(s) to ${outputFile} in ${(summary.durationMs / 1000).toFixed(1)}s` +
            (summary.paywall?.limited ? ' (free-tier cap applied)' : ''),
    );
    if (summary.notes.length) console.log(`Run notes: ${summary.notes.join(' | ')}`);
    console.log(`Paywall: ${JSON.stringify(summary.paywall)}`);
    if (process.env.TRAFFIC_REPORT === '1') console.log(client.formatTrafficReport());
    return 0;
}

main()
    .then((code) => process.exit(code))
    .catch((error) => {
        console.error(error instanceof Error ? error.message : String(error));
        process.exit(1);
    });
