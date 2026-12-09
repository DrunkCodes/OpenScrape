/**
 * Local testing entry point.
 * Run: npm run start:local
 *
 * Nothing here is used on the Apify platform, where main.ts takes over.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runActor } from './runner.js';
import type { DatasetRecord, LocalRunOptions } from './types.js';
import { AngiClient } from './utils/angiClient.js';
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
        const value = trimmed
            .slice(eqIndex + 1)
            .trim()
            .replace(/^['"]|['"]$/g, '');
        process.env[key] ??= value;
    }
}

function loadInput(path: string): LocalRunOptions & Record<string, unknown> {
    if (!existsSync(path)) {
        throw new Error(`Missing ${path}. Create local.input.json from local.input.example.json.`);
    }
    return JSON.parse(readFileSync(path, 'utf-8'));
}

async function main(): Promise<number> {
    loadDotenv();

    const inputPath = process.env.LOCAL_INPUT ?? DEFAULT_INPUT;
    const actorInput = loadInput(inputPath);
    const {
        useProxy = true,
        outputFile = 'output/local_results.json',
        ...input
    } = actorInput as LocalRunOptions & Record<string, unknown>;

    let proxyUrls: string[] = [];
    if (useProxy) {
        const config = readProxyEnv();
        if (config) {
            config.country = process.env.PROXY_COUNTRY?.trim().toLowerCase() || 'us';
            console.log(describeProxyRouting(config));
            proxyUrls = buildRotatingProxyUrls(config);
            console.log(`Using connection pool (${proxyUrls.length} sessions)`);
        } else {
            console.warn('useProxy is true but no proxy is configured — running without a connection pool');
        }
    }

    let proxyIndex = 0;
    const getProxyUrl = async (): Promise<string | undefined> => {
        if (!proxyUrls.length) return undefined;
        const url = proxyUrls[proxyIndex % proxyUrls.length];
        proxyIndex += 1;
        return url;
    };

    const client = new AngiClient({
        getProxyUrl,
        freshProxyUrl: getProxyUrl,
        poolSize: Math.max(3, Math.min(proxyUrls.length || 3, 8)),
        delayBetweenRequestsMs: Number(input.delayBetweenRequestsMs) || 250,
        log: (message) => console.log(`[INFO] ${message}`),
    });

    const outputPath = resolve(PROJECT_ROOT, outputFile);
    mkdirSync(dirname(outputPath), { recursive: true });
    let savedCount = 0;
    const useJsonl = outputFile.endsWith('.jsonl');
    writeFileSync(outputPath, useJsonl ? '' : '[\n', 'utf-8');

    const startedAt = Date.now();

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

    const seconds = ((Date.now() - startedAt) / 1000).toFixed(1);
    console.log(`Saved ${savedCount} result(s) to ${outputFile} in ${seconds}s`);
    console.log(`Summary: ${JSON.stringify(summary)}`);

    return 0;
}

main()
    .then((code) => process.exit(code))
    .catch((error) => {
        console.error(error instanceof Error ? error.message : String(error));
        process.exit(1);
    });
