/**
 * Local testing entry point.
 * Run: npm run start:local
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runActor } from './runner.js';
import { normalizeInput } from './normalizeInput.js';
import type { ActorInput, DatasetRecord } from './types.js';
import { HttpClient } from './utils/httpClient.js';
import { describeProxyRouting } from './utils/proxy.js';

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
    const rawLocal = loadInput(inputPath);
    const { useProxy = true, outputFile = 'output/local_results.jsonl', ...actorInput } = rawLocal;
    const input = normalizeInput(actorInput);

    let proxyConfig: { login: string; password: string; host: string; port: number } | null = null;
    if (useProxy) {
        const host = process.env.PROXY_HOST?.trim();
        const port = Number.parseInt(process.env.PROXY_PORT ?? '', 10);
        if (host && port) {
            proxyConfig = {
                host,
                port,
                login: process.env.PROXY_USERNAME?.trim() ?? '',
                password: process.env.PROXY_PASSWORD?.trim() ?? '',
            };
            console.log(describeProxyRouting(process.env.PROXY_COUNTRY ?? 'us'));
        } else {
            console.warn('useProxy is true but proxy environment variables are not set — running without proxy');
        }
    }

    const client = new HttpClient({
        proxy: proxyConfig,
        proxyCountry: process.env.PROXY_COUNTRY?.trim().toLowerCase() || input.country.toLowerCase(),
        timeoutMs: 30_000,
        maxRetries: input.retries,
        log: (message) => console.log(message),
    });

    const outputPath = resolve(PROJECT_ROOT, outputFile);
    mkdirSync(dirname(outputPath), { recursive: true });
    writeFileSync(outputPath, '', 'utf-8');
    let savedCount = 0;

    const summary = await runActor(
        input,
        client,
        async (record: DatasetRecord) => {
            appendFileSync(outputPath, `${JSON.stringify(record)}\n`, 'utf-8');
            savedCount += 1;
        },
        {
            info: (message) => console.log(`[INFO] ${message}`),
            warning: (message) => console.warn(`[WARN] ${message}`),
            error: (message) => console.error(`[ERROR] ${message}`),
        },
    );

    console.log(
        `Saved ${savedCount} result(s) to ${outputFile}. ` +
            `paywall=${JSON.stringify(summary.paywall)}`,
    );
    return 0;
}

main()
    .then((code) => process.exit(code))
    .catch((error) => {
        console.error('Local run failed:', error instanceof Error ? error.name : 'unknown error');
        process.exit(1);
    });
