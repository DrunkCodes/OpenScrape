/**
 * Local testing entry point.
 * Run: npm run start:local
 *
 * Reads input from local.input.json and proxy settings from .env.
 * The free-tier gate reads APIFY_USER_IS_PAYING / APIFY_USER_PRICING_TIER
 * from the environment, so both platform scenarios can be simulated locally.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runActor } from './runner.js';
import type { ActorInput, DatasetRecord, LocalRunOptions } from './types.js';
import { PhClient } from './utils/phClient.js';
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
        process.env[key] ??= value;
    }
}

function loadInput(path: string): ActorInput & LocalRunOptions {
    if (!existsSync(path)) {
        throw new Error(`Missing ${path}. Create local.input.json from local.input.example.json.`);
    }
    return JSON.parse(readFileSync(path, 'utf-8'));
}

async function main(): Promise<number> {
    loadDotenv();

    const inputPath = process.env.LOCAL_INPUT ?? DEFAULT_INPUT;
    const actorInput = loadInput(inputPath);
    const { useProxy = true, outputFile = 'output/local_results.json', ...input } = actorInput;

    let proxyUrls: string[] = [];
    if (useProxy) {
        const config = readProxyEnv();
        if (config) {
            config.country = process.env.PROXY_COUNTRY?.trim().toLowerCase() || 'us';
            console.log(describeProxyRouting(config));
            proxyUrls = buildRotatingProxyUrls(config);
            console.log(`Using proxy pool (${proxyUrls.length} sessions)`);
        } else {
            console.warn('useProxy is true but proxy env vars are not set — running without proxy');
        }
    } else {
        console.log('Proxy disabled by user — running without proxy');
    }

    let proxyIndex = 0;
    const client = new PhClient({
        getProxyUrl: async () => {
            if (!proxyUrls.length) return undefined;
            const url = proxyUrls[proxyIndex % proxyUrls.length];
            proxyIndex += 1;
            return url;
        },
        log: (message) => console.log(message),
    });

    const outputPath = resolve(PROJECT_ROOT, outputFile);
    mkdirSync(dirname(outputPath), { recursive: true });
    let savedCount = 0;
    const useJsonl = outputFile.endsWith('.jsonl');
    writeFileSync(outputPath, useJsonl ? '' : '[\n', 'utf-8');

    const summary = await runActor(
        input,
        client,
        async (record: DatasetRecord) => {
            if (useJsonl) {
                appendFileSync(outputPath, `${JSON.stringify(record)}\n`, 'utf-8');
            } else {
                const prefix = savedCount === 0 ? '' : ',\n';
                appendFileSync(outputPath, `${prefix}${JSON.stringify(record, null, 2)}`, 'utf-8');
            }
            savedCount += 1;
            return true;
        },
        {
            info: (message) => console.log(`[INFO] ${message}`),
            warning: (message) => console.warn(`[WARN] ${message}`),
            error: (message) => console.error(`[ERROR] ${message}`),
        },
    );

    if (!useJsonl) appendFileSync(outputPath, '\n]\n', 'utf-8');
    console.log(`Saved ${savedCount} result(s) to ${outputPath}`);
    console.log(
        `Summary: totalPushed=${summary.totalPushed}, spendingLimitReached=${summary.spendingLimitReached}, ` +
            `paywall=${JSON.stringify(summary.paywall)}` +
            (summary.errors.length ? `, errors=${JSON.stringify(summary.errors)}` : ''),
    );

    return 0;
}

main()
    .then((code) => process.exit(code))
    .catch((error) => {
        // Never print raw error objects — fixed user-facing sentences only.
        console.error(safeErrorMessage(error));
        process.exit(1);
    });
