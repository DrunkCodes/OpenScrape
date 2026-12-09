/**
 * Local testing entry point.
 * Run: npm run start:local
 * Reads local.input.json and connection settings from .env (never committed).
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runActor } from './runner.js';
import type { ActorInput, DatasetRecord } from './types.js';
import { FoursquareClient, resolveAccessKey } from './utils/foursquareClient.js';
import { buildRotatingProxyUrls, describeProxyRouting, readProxyEnv } from './utils/proxy.js';
import { safeErrorMessage } from './utils/safeLog.js';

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
        if (value) process.env[key] ??= value;
    }
}

function loadInput(): ActorInput {
    if (!existsSync(DEFAULT_INPUT)) {
        console.log('[localMain] No local.input.json — running the built-in demo input.');
        return {
            enableSearch: true,
            searchTasks: [{ query: 'coffee shops', location: 'Austin, TX', placesPerQuery: 10 }],
            placesPerQuery: 10,
            fetchPlaceDetails: true,
            maxItems: 10,
        };
    }
    return JSON.parse(readFileSync(DEFAULT_INPUT, 'utf-8')) as ActorInput;
}

async function main(): Promise<number> {
    loadDotenv();

    const input = loadInput();

    let proxyUrls: string[] = [];
    const config = readProxyEnv();
    if (config) {
        console.log(`[localMain] ${describeProxyRouting(config)} — used for website contact-detail lookups`);
        proxyUrls = buildRotatingProxyUrls(config);
    } else {
        console.warn('[localMain] No connection routing configured — website lookups run directly');
    }

    let proxyIndex = 0;
    const getProxyUrl = async (): Promise<string | undefined> => {
        if (!proxyUrls.length) return undefined;
        const url = proxyUrls[proxyIndex % proxyUrls.length];
        proxyIndex += 1;
        return url;
    };

    const client = new FoursquareClient({
        apiKey: resolveAccessKey(input.foursquareApiKey),
        getProxyUrl,
    });

    if (!client.hasAccessKey()) {
        console.warn(
            '[localMain] No Foursquare developer access key found. Set FOURSQUARE_API_KEY in .env or paste a key in local.input.json.',
        );
    }

    const outputFile = resolve(PROJECT_ROOT, 'output/local_results.jsonl');
    mkdirSync(dirname(outputFile), { recursive: true });
    writeFileSync(outputFile, '', 'utf-8');
    let savedCount = 0;

    const startedAt = Date.now();

    const summary = await runActor(
        input,
        client,
        async (record: DatasetRecord) => {
            appendFileSync(outputFile, `${JSON.stringify(record)}\n`, 'utf-8');
            savedCount += 1;
            console.log(
                `[PUSH ${savedCount}] ${record.name} — ${record.category} — ${record.phone ?? 'no phone'} — ${record.website ?? 'no website'}`,
            );
            return true;
        },
        {
            info: (message) => console.log(`[INFO] ${message}`),
            warning: (message) => console.warn(`[WARN] ${message}`),
            error: (message) => console.error(`[ERROR] ${message}`),
        },
    );

    console.log(`\n[localMain] Collection finished in ${((Date.now() - startedAt) / 1000).toFixed(1)}s`);
    console.log(`[localMain] Saved ${savedCount} result(s) to output/local_results.jsonl`);
    console.log(`[localMain] Paywall: ${JSON.stringify(summary.paywall)}`);
    console.log(`[localMain] Details added: ${summary.detailsFetched} | reviews: ${summary.reviewsAdded}`);
    if (summary.errors.length) console.log(`[localMain] Errors: ${summary.errors.join(' | ')}`);
    return 0;
}

main()
    .then((code) => process.exit(code))
    .catch((error) => {
        // Never print raw errors — they can contain connection details.
        console.error(`[ERROR] Run failed: ${safeErrorMessage(error)}`);
        process.exit(1);
    });
