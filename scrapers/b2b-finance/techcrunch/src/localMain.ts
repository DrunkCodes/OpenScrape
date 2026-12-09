/**
 * Local testing entry point.
 * Run: npm run start:local
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeInput } from './normalizeInput.js';
import { runActor } from './runner.js';
import type { ActorInput, DatasetRecord } from './types.js';
import { NewsClient } from './utils/newsClient.js';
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

function loadInput(path: string): ActorInput & { useProxy?: boolean; outputFile?: string } {
    if (!existsSync(path)) {
        throw new Error(`Missing ${path}. Create local.input.json from the project template.`);
    }
    return JSON.parse(readFileSync(path, 'utf-8'));
}

async function main(): Promise<number> {
    loadDotenv();

    const inputPath = process.env.LOCAL_INPUT ?? DEFAULT_INPUT;
    const actorInput = loadInput(inputPath);
    const { useProxy = true, outputFile = 'output/local_results.json', ...rawInput } = actorInput;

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
    }

    let proxyIndex = 0;
    const getProxyUrl = async (): Promise<string | undefined> => {
        if (!proxyUrls.length) return undefined;
        const url = proxyUrls[proxyIndex % proxyUrls.length];
        proxyIndex += 1;
        return url;
    };

    const client = new NewsClient({
        getProxyUrl,
        log: (message) => console.log(message),
    });

    const config = readProxyEnv();
    const proxyForLeadDetails =
        useProxy && config
            ? {
                host: config.host,
                port: config.port,
                username: config.username ?? '',
                password: config.password ?? '',
                country: config.country,
                poolSize: config.poolSize,
            }
            : null;

    const input = normalizeInput(rawInput);

    const outputPath = resolve(PROJECT_ROOT, outputFile);
    mkdirSync(dirname(outputPath), { recursive: true });
    const useJsonl = outputFile.endsWith('.jsonl');
    let savedCount = 0;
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
        },
        {
            info: (message) => console.log(`[INFO] ${message}`),
            warning: (message) => console.warn(`[WARN] ${message}`),
            error: (message) => console.error(`[ERROR] ${message}`),
        },
        proxyForLeadDetails,
    );

    if (!useJsonl) appendFileSync(outputPath, '\n]\n', 'utf-8');

    console.log('\n--- Run summary ---');
    console.log(JSON.stringify(summary, null, 2));
    console.log(`Saved ${savedCount} result(s) to ${outputPath}`);

    return 0;
}

main()
    .then((code) => process.exit(code))
    .catch((error) => {
        // Fixed user-safe failure line — raw errors can embed internals.
        const raw = error instanceof Error ? error.message : String(error);
        const safe = /input/i.test(raw) ? raw : 'The run failed because of an unexpected problem. Please retry.';
        console.error(safe);
        process.exit(1);
    });
