/**
 * Local testing entry point.
 * Run: npm run start:local
 * Reads local.input.json and connection settings from .env (never committed).
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { InputError, runActor } from './runner.js';
import type { DatasetRecord, PushOutcome } from './types.js';
import { EuropagesClient } from './utils/europagesClient.js';
import { buildRotatingProxyUrls, describeProxyRouting, readProxyEnv } from './utils/proxy.js';
import { sanitizeErrorMessage } from './utils/safeLog.js';
import { conformRecordToSchema } from './utils/datasetSchema.js';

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

function loadInput(path: string): Record<string, unknown> {
    if (!existsSync(path)) {
        throw new Error(`Missing ${path}. Create local.input.json from local.input.example.json.`);
    }
    return JSON.parse(readFileSync(path, 'utf-8')) as Record<string, unknown>;
}

async function main(): Promise<number> {
    loadDotenv();

    const inputPath = process.env.LOCAL_INPUT ?? DEFAULT_INPUT;
    const actorInput = loadInput(inputPath);
    const { useProxy = true, outputFile = 'output/local_results.jsonl', ...input } = actorInput as {
        useProxy?: boolean;
        outputFile?: string;
    } & Record<string, unknown>;

    let proxyUrls: string[] = [];
    if (useProxy) {
        const config = readProxyEnv();
        if (config) {
            config.country = process.env.PROXY_COUNTRY?.trim().toLowerCase() || 'us';
            console.log(describeProxyRouting(config));
            proxyUrls = buildRotatingProxyUrls(config);
            console.log(`Using connection pool (${proxyUrls.length} sessions)`);
        } else {
            console.warn('useProxy is true but no connection settings are present — running without a pool');
        }
    }

    let proxyIndex = 0;
    const getProxyUrl = async (): Promise<string | undefined> => {
        if (!proxyUrls.length) return undefined;
        const url = proxyUrls[proxyIndex % proxyUrls.length];
        proxyIndex += 1;
        return url;
    };

    const client = new EuropagesClient({
        getProxyUrl,
        getProxyUrlForLane: getProxyUrl,
        log: (message) => console.log(`[INFO] ${message}`),
    });

    const outputPath = resolve(PROJECT_ROOT, outputFile);
    mkdirSync(dirname(outputPath), { recursive: true });
    writeFileSync(outputPath, '', 'utf-8');
    let savedCount = 0;

    const summary = await runActor(
        input,
        client,
        async (record: DatasetRecord): Promise<PushOutcome> => {
            try {
                // Write exactly what a platform run would write, so local runs
                // surface any dataset-schema mismatch before a platform run does.
                const { record: conformed } = conformRecordToSchema(record as unknown as Record<string, unknown>);
                appendFileSync(outputPath, `${JSON.stringify(conformed)}\n`, 'utf-8');
                savedCount += 1;
                return { ok: true };
            } catch {
                return {
                    ok: false,
                    reason: 'save-failed',
                    saved: false,
                    detail: 'the local output file could not be written',
                };
            }
        },
        {
            info: (message) => console.log(`[INFO] ${message}`),
            warning: (message) => console.warn(`[WARN] ${message}`),
            error: (message) => console.error(`[ERROR] ${message}`),
        },
    );

    await client.dispose().catch(() => undefined);

    console.log(`Saved ${savedCount} result(s) to ${outputFile}`);
    console.log(`Summary: ${JSON.stringify(summary)}`);

    return 0;
}

main()
    .then((code) => process.exit(code))
    .catch((error) => {
        // Input problems are written for the user and safe to show. Anything
        // else is sanitized — raw errors can contain connection details.
        console.error(
            error instanceof InputError ? `[ERROR] ${error.message}` : `[ERROR] Run failed: ${sanitizeErrorMessage(error)}`,
        );
        process.exit(1);
    });
