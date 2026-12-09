/**
 * Local testing entry point.
 * Run: npm run start:local
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ContactClient } from './clients/contactClient.js';
import { ResyClient } from './clients/resyClient.js';
import { ENRICHMENT } from './config/constants.js';
import { ContactEnricher, readEnrichmentOptions } from './features/contactEnrichment.js';
import { runActor } from './runner.js';
import type { ActorInput, DatasetRecord, LocalRunOptions, RunLogger, WebhookFormat } from './types.js';
import { LogMessages, describeFailure } from './utils/actorLog.js';
import { createProxyResolver, describeProxyRouting, readProxyEnv } from './utils/proxy.js';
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
        throw new Error(`Missing ${path}. Create local.input.json from the project template.`);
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
        proxyCountry,
        ...input
    } = actorInput;

    const proxyConfig = useProxy ? readProxyEnv() : null;
    if (proxyConfig) {
        console.log(`Proxy: ${describeProxyRouting({ ...proxyConfig, country: proxyCountry ?? proxyConfig.country })}`);
    } else if (useProxy) {
        console.warn('useProxy is true but PROXY_HOST/PROXY_PORT are not set — running without proxy');
    }

    const resolvedCountry = proxyCountry ?? proxyConfig?.country;

    const client = new ResyClient({
        localProxyConfig: proxyConfig,
        proxyCountry: resolvedCountry,
    });

    const runLog: RunLogger = {
        info: (message) => console.log(`[INFO] ${message}`),
        warning: (message) => console.warn(`[WARN] ${message}`),
        error: (message) => console.error(`[ERROR] ${message}`),
    };

    const contactClient = new ContactClient({
        getProxyUrl: createProxyResolver({
            localProxyConfig: proxyConfig,
            proxyCountry: resolvedCountry,
        }),
        maxAttempts: ENRICHMENT.maxAttempts,
    });
    const enricher =
        input.enableContactEnrichment === true
            ? new ContactEnricher(contactClient, runLog, readEnrichmentOptions())
            : null;

    const outputPath = resolve(PROJECT_ROOT, outputFile);
    mkdirSync(dirname(outputPath), { recursive: true });
    let savedCount = 0;
    const useJsonl = outputFile.endsWith('.jsonl');
    writeFileSync(outputPath, useJsonl ? '' : '[\n', 'utf-8');

    const webhookUrl = (input.webhookUrl ?? '').trim();
    const webhookFormat: WebhookFormat = input.webhookFormat === 'slack' ? 'slack' : 'json';
    if (webhookUrl) console.log(`[INFO] ${LogMessages.webhookEnabled}`);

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
            if (webhookUrl) {
                await sendWebhook(record, webhookUrl, webhookFormat, (message) =>
                    console.warn(`[WARN] ${message}`),
                );
            }
            return true;
        },
        runLog,
        enricher,
    );

    if (!useJsonl) appendFileSync(outputPath, '\n]\n', 'utf-8');
    console.log(`Saved ${savedCount} result(s) to ${outputPath}`);
    console.log(`Summary: ${JSON.stringify(summary, null, 2)}`);

    return 0;
}

main()
    .then((code) => process.exit(code))
    .catch((error) => {
        // Safe, fixed sentence only — never the raw error object.
        console.error(`[ERROR] ${describeFailure(error)}`);
        process.exit(1);
    });
