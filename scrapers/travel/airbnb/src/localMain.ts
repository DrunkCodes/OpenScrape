/**
 * Local testing entry point.
 * Run: npm run start:local
 *
 * Reads local.input.json and connection settings from .env, writes rows to
 * output/ and prints the run summary. Platform pay-status env vars are read the
 * same way as in production, so you can simulate free / paying runs locally.
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CollectionClient } from './client.js';
import { InputValidationError } from './normalizeInput.js';
import { runActor } from './runner.js';
import type { ActorInput, DatasetRecord, LocalRunOptions, RunLogger } from './types.js';
import { pacerFromEnv } from './utils/pool.js';
import { buildRotatingProxyUrls, createProxyRotator, describeProxyRouting, readProxyEnv } from './utils/proxy.js';
import { LogMessages, scrub } from './utils/safeLog.js';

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

    const inputPath = process.env.LOCAL_INPUT ?? DEFAULT_INPUT;
    const actorInput = { ...loadInput(inputPath) };
    const { useProxy = true, outputFile = 'output/local_results.jsonl', ...input } = actorInput;

    let getProxyUrl: (() => Promise<string | undefined>) | undefined;
    if (useProxy) {
        const config = readProxyEnv();
        if (config) {
            config.country = process.env.PROXY_COUNTRY?.trim().toLowerCase() || config.country;
            console.log(describeProxyRouting(config));
            const urls = buildRotatingProxyUrls(config);
            console.log(`Using a pool of ${urls.length} rotating sessions.`);
            getProxyUrl = createProxyRotator(urls);
        } else {
            console.warn('useProxy is true but no connection settings found in .env — running without a proxy.');
        }
    }

    const pacer = pacerFromEnv();
    const client = new CollectionClient({
        getProxyUrl,
        maxRetries: input.maxRetries ?? 3,
        pacer,
        onRetry: () => console.log(`[INFO] ${LogMessages.requestRetry}`),
        onSuccess: () => pacer.noteSuccess(),
        onBusy: () => pacer.noteBusy(),
    });

    const log: RunLogger = {
        info: (message) => console.log(`[INFO] ${scrub(message)}`),
        warning: (message) => console.warn(`[WARN] ${scrub(message)}`),
        error: (message) => console.error(`[ERROR] ${scrub(message)}`),
    };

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
        log,
    );

    const summaryPath = resolve(PROJECT_ROOT, 'output/local_summary.json');
    writeFileSync(summaryPath, JSON.stringify(summary, null, 2), 'utf-8');

    console.log(`\nSaved ${savedCount} row(s) to ${outputPath}`);
    console.log(`Run summary → ${summaryPath}`);
    console.log(JSON.stringify(summary, null, 2));

    return 0;
}

main()
    .then((code) => process.exit(code))
    .catch((error) => {
        // Input problems are safe to show; anything else becomes a fixed sentence,
        // because a raw error can carry URLs or connection details.
        if (error instanceof InputValidationError) {
            console.error(`[ERROR] ${error.message}`);
            process.exit(1);
        }
        console.error('[ERROR] The run could not start. Check local.input.json and .env.');
        if (process.env.LOCAL_DEBUG === '1') console.error(error);
        process.exit(1);
    });
