/**
 * Local testing entry point.
 * Run: npm run start:local
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TripadvisorClient } from './clients/tripadvisorClient.js';
import { runActor } from './runner.js';
import type { ActorInput, DatasetRecord, LocalRunOptions } from './types.js';
import { buildProxyUrl, describeProxyRouting, nextSessionId, readProxyEnv } from './utils/proxy.js';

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
        throw new Error(`Missing ${path}. Create local.input.json from the project template.`);
    }
    return JSON.parse(readFileSync(path, 'utf-8'));
}

async function main(): Promise<number> {
    loadDotenv();

    const startedAt = Date.now();
    const stamp = (): string => `[+${((Date.now() - startedAt) / 1000).toFixed(1)}s]`;

    const inputPath = process.env.LOCAL_INPUT ?? DEFAULT_INPUT;
    const actorInput = loadInput(inputPath);
    const { useProxy = true, outputFile = 'output/local_results.json', ...input } = actorInput;

    let proxyConfig: ReturnType<typeof readProxyEnv> = null;
    if (useProxy) {
        proxyConfig = readProxyEnv();
        if (proxyConfig) {
            proxyConfig.country = process.env.PROXY_COUNTRY?.trim().toLowerCase() || 'us';
            console.log(`Proxy: ${describeProxyRouting(proxyConfig)}`);
        } else {
            console.warn('useProxy is true but PROXY_HOST/PROXY_PORT are not set — running without proxy');
        }
    }

    const client = new TripadvisorClient({
        // Same shape as the platform: a fresh route for every attempt.
        getProxyUrl: async () => (proxyConfig ? buildProxyUrl(proxyConfig, nextSessionId()) : undefined),
        log: (message) => console.log(`${stamp()} ${message}`),
        // Local runs only: makes slow attempts visible while tuning.
        // Local runs only: makes slow or failing attempts visible while tuning.
        onAttempt: ({ attempt, ms, ok, status, reason, code, cause }) => {
            if (ms < 2_000 && ok) return;
            const detail = status ? `status ${status}` : `${reason}${code ? ` ${code}` : ''}`;
            console.log(`${stamp()}     attempt ${attempt}: ${ok ? 'ok' : 'failed'} (${detail}) in ${ms}ms`);
            if (!ok && cause && process.env.LOCAL_DEBUG === '1') {
                console.log(`${stamp()}       cause: ${cause.slice(0, 200)}`);
            }
        },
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
            info: (message) => console.log(`${stamp()} [INFO] ${message}`),
            warning: (message) => console.warn(`${stamp()} [WARN] ${message}`),
            error: (message) => console.error(`${stamp()} [ERROR] ${message}`),
        },
    );

    if (!useJsonl) appendFileSync(outputPath, '\n]\n', 'utf-8');
    console.log(`Saved ${savedCount} result(s) to ${outputPath}`);
    console.log(`Summary: ${JSON.stringify(summary)}`);

    return 0;
}

main()
    .then((code) => process.exit(code))
    .catch(() => {
        console.error('Local run failed — check your input and try again.');
        process.exit(1);
    });
