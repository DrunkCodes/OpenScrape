/**
 * Local testing entry point — ungated.
 * Run: npm run start:local
 * Reads local.input.json and connection settings from .env (never committed).
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runActor } from './runner.js';
import type { ActorInput, DatasetRecord, LocalRunOptions, RunSummary } from './types.js';
import { ThumbtackClient } from './utils/thumbtackClient.js';
import { buildProxyUrl, describeProxyRouting, readProxyEnv } from './utils/proxy.js';
import { safeFailureMessage } from './utils/safeLog.js';
import { isValidationError } from './utils/validationError.js';
import { sendWebhook } from './utils/webhook.js';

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

function loadInput(path: string): ActorInput & LocalRunOptions {
    if (!existsSync(path)) {
        throw new Error(`Missing ${path}. Create local.input.json from local.input.example.json.`);
    }
    return JSON.parse(readFileSync(path, 'utf-8')) as ActorInput & LocalRunOptions;
}

async function main(): Promise<number> {
    loadDotenv();

    const inputPath = process.env.LOCAL_INPUT ?? DEFAULT_INPUT;
    const actorInput = loadInput(inputPath);
    const { useProxy = true, outputFile = 'output/local_results.jsonl', ...input } = actorInput;

    let newProxyUrl: (sessionId: string) => Promise<string | undefined> = async () => undefined;
    const envConfig = readProxyEnv();
    if (useProxy && envConfig) {
        const country = (input.proxyConfiguration?.apifyProxyCountry ?? 'US').toUpperCase();
        envConfig.country = country === 'UK' ? 'gb' : country.toLowerCase();
        console.log(describeProxyRouting(envConfig));
        // One session per slot, and a brand-new one whenever a slot is replaced.
        newProxyUrl = async (sessionId: string) => buildProxyUrl(envConfig, sessionId);
    } else if (useProxy) {
        console.warn('useProxy is true but no owner connection is configured — running without one');
    }

    const client = new ThumbtackClient({
        newProxyUrl,
        poolSize: envConfig?.poolSize ?? 6,
        log: {
            info: (message) => console.log(`[INFO] ${message}`),
            warning: (message) => console.warn(`[WARN] ${message}`),
            error: (message) => console.error(`[ERROR] ${message}`),
        },
    });

    const outputPath = resolve(PROJECT_ROOT, outputFile);
    mkdirSync(dirname(outputPath), { recursive: true });
    appendFileSync(outputPath, '', { flag: 'w' });
    let savedCount = 0;

    const summary: RunSummary = await runActor(
        input as unknown as Record<string, unknown>,
        client,
        async (record: DatasetRecord) => {
            appendFileSync(outputPath, `${JSON.stringify(record)}\n`, 'utf-8');
            savedCount += 1;
            if (input.webhookUrl) {
                await sendWebhook(record, input.webhookUrl, input.webhookFormat ?? 'json', (message) =>
                    console.warn(`[WARN] ${message}`),
                );
            }
            return true;
        },
        {
            info: (message) => console.log(`[INFO] ${message}`),
            warning: (message) => console.warn(`[WARN] ${message}`),
            error: (message) => console.error(`[ERROR] ${message}`),
        },
    );

    console.log(`Saved ${savedCount} result(s) to ${outputFile}`);
    console.log(`Paywall: ${JSON.stringify(summary.paywall)}`);
    if (summary.spendingLimitReached) console.log('Spending limit reached during run');
    if (savedCount === 0) {
        console.warn('No results were collected for this input. Check the trade and location, or try again later.');
    }
    return 0;
}

main()
    .then((code) => process.exit(code))
    .catch((error) => {
        // Input errors are written for the user and shown as-is.
        if (isValidationError(error)) {
            console.error(`Input error: ${error.message}`);
            process.exit(1);
        }
        // Never print a raw error — it can embed connection details.
        console.error(`Run failed. ${safeFailureMessage(error)}`);
        process.exit(1);
    });
