/**
 * Local testing entry point.
 * Run: npm run start:local
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runActor } from './runner.js';
import type { DatasetRecord, LocalRunOptions } from './types.js';
import { createConsoleLogger } from './utils/actorLog.js';
import { buildProxyUrl, describeProxyRouting, readProxyEnv } from './utils/proxy.js';
import { createFileSessionCache } from './utils/sessionCache.js';
import { TrustpilotBrowser } from './utils/trustpilotBrowser.js';
import { TrustpilotClient } from './utils/trustpilotClient.js';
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
        const value = trimmed.slice(eqIndex + 1).trim().replace(/^['"]|['"]$/g, '');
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

    const startedAt = Date.now();
    const stamp = (): string => `[+${((Date.now() - startedAt) / 1000).toFixed(1)}s]`;

    const inputPath = process.env.LOCAL_INPUT ?? DEFAULT_INPUT;
    const actorInput = loadInput(inputPath);
    const { useProxy = true, outputFile = 'output/local_results.json', ...input } = actorInput;

    // One sticky route for the whole run so the warm session stays valid.
    let proxyUrl: string | undefined;
    if (useProxy) {
        const config = readProxyEnv();
        if (config) {
            config.country = process.env.PROXY_COUNTRY?.trim().toLowerCase() || 'us';
            console.log(describeProxyRouting(config));
            const sessionId = `tp${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
            proxyUrl = buildProxyUrl(config, sessionId);
        } else {
            console.warn('useProxy is true but no local connection is configured — running without a pool');
        }
    }

    const getProxyUrl = async (): Promise<string | undefined> => proxyUrl;

    const browser = new TrustpilotBrowser({
        getProxyUrl,
        log: (message) => console.log(`${stamp()} [INFO] ${message}`),
    });

    // The cache file is gitignored; deleting it forces a fresh browser warm-up.
    const sessionCache = createFileSessionCache(resolve(PROJECT_ROOT, '.cache', 'trustpilot-session.json'));

    const client = new TrustpilotClient({
        getProxyUrl,
        browser,
        log: (message) => console.log(`${stamp()} [INFO] ${message}`),
        sessionCache,
    });

    const webhookUrl = String(input.webhookUrl ?? '').trim();
    const webhookFormat = input.webhookFormat === 'slack' ? 'slack' : 'json';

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
            if (webhookUrl) {
                await sendWebhook(record, webhookUrl, webhookFormat, (m) => console.warn(`[WARN] ${m}`));
            }
            return true;
        },
        createConsoleLogger(),
    );

    if (!useJsonl) appendFileSync(outputPath, '\n]\n', 'utf-8');
    console.log(`Saved ${savedCount} result(s) to ${outputFile}`);
    console.log(`Summary: ${JSON.stringify(summary)}`);

    await client.close();
    await browser.close();

    return 0;
}

main()
    .then((code) => process.exit(code))
    .catch((error) => {
        console.error(error instanceof Error ? error.message : String(error));
        process.exit(1);
    });
