/**
 * Local testing entry point — ungated (no platform env vars ⇒ no paywall).
 * Run: npm run start:local
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runActor, validateInput } from './runner.js';
import { normalizeInput } from './normalizeInput.js';
import type { ActorInput, DatasetRecord, LocalRunOptions, RunSummary } from './types.js';
import { HealthgradesClient } from './utils/client.js';
import { buildRotatingProxyUrls, describeProxyRouting, readProxyEnv } from './utils/proxy.js';
import { applyFreeTier } from './utils/paywall.js';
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
    const { useProxy = true, outputFile = 'output/local_results.json', ...input } = actorInput;

    let proxyUrls: string[] = [];
    let proxyConfig = readProxyEnv();
    if (useProxy) {
        if (proxyConfig) {
            proxyConfig.country = process.env.PROXY_COUNTRY?.trim().toLowerCase() || 'us';
            console.log(describeProxyRouting(proxyConfig));
            proxyUrls = buildRotatingProxyUrls(proxyConfig);
            console.log(`Using a rotating connection pool (${proxyUrls.length} sessions)`);
        } else {
            console.warn('useProxy is true but PROXY_HOST/PROXY_PORT are not set — running without proxy');
        }
    }

    let proxyIndex = 0;
    const getProxyUrl = async (): Promise<string | undefined> => {
        if (!proxyUrls.length) return undefined;
        const url = proxyUrls[proxyIndex % proxyUrls.length];
        proxyIndex += 1;
        return url;
    };

    const client = new HealthgradesClient({
        getProxyUrl,
        log: {
            info: (message) => console.log(`[INFO] ${message}`),
            warning: (message) => console.warn(`[WARN] ${message}`),
            error: (message) => console.error(`[ERROR] ${message}`),
        },
    });

    const normalized = normalizeInput(input);
    try {
        validateInput(normalized);
    } catch (error) {
        console.error(`Input error: ${error instanceof Error ? error.message : String(error)}`);
        return 1;
    }

    // Free-tier gate — mirrors the platform entry point. When the Apify
    // platform env vars are absent (plain local dev), nothing is gated.
    const paywall = applyFreeTier(normalized.maxItems);
    normalized.maxItems = paywall.effectiveMaxItems;
    if (paywall.detected) {
        const tier = paywall.pricingTier ? `, tier: ${paywall.pricingTier}` : '';
        if (paywall.isPaying) {
            console.log('Paying user — full output.');
        } else if (paywall.blocked) {
            console.warn(
                `This Actor requires a paid Apify plan${tier}. No data will be exported — ` +
                    `free accounts cannot run it. Upgrade your Apify plan to access the data.`,
            );
        } else {
            console.warn(
                `Free tier active — results are capped at ${paywall.freeTierMaxItems} per run${tier}. ` +
                    `Upgrade to a paid Apify plan to get full, unlimited data.`,
            );
        }
    }
    if (paywall.blocked) {
        const summary: RunSummary = {
            totalPushed: 0,
            requestsMade: 0,
            spendingLimitReached: false,
            stoppedReason: 'free_tier_blocked',
            paywall: {
                detected: true,
                isPaying: false,
                pricingTier: paywall.pricingTier,
                blocked: true,
                limited: false,
                freeTierMaxItems: paywall.freeTierMaxItems,
            },
            errors: [],
        };
        console.log(`OUTPUT: ${JSON.stringify(summary, null, 2)}`);
        console.log('Upgrade to a paid Apify plan to access the data.');
        return 0;
    }

    const outputPath = resolve(PROJECT_ROOT, outputFile);
    mkdirSync(dirname(outputPath), { recursive: true });
    const useJsonl = outputFile.endsWith('.jsonl');
    let savedCount = 0;
    writeFileSyncEmpty(outputPath, useJsonl);

    await runActor(
        normalized,
        client,
        {
            pushData: async (record: DatasetRecord) => {
                if (useJsonl) {
                    appendFileSync(outputPath, `${JSON.stringify(record)}\n`, 'utf-8');
                } else {
                    const prefix = savedCount === 0 ? '' : ',\n';
                    appendFileSync(outputPath, `${prefix}${JSON.stringify(record, null, 2)}`, 'utf-8');
                }
                savedCount += 1;
                if (normalized.webhookUrl) {
                    await sendWebhook(record, normalized.webhookUrl, normalized.webhookFormat, (m) =>
                        console.warn(`[WARN] ${m}`),
                    );
                }
                return true;
            },
            log: {
                info: (message) => console.log(`[INFO] ${message}`),
                warning: (message) => console.warn(`[WARN] ${message}`),
                error: (message) => console.error(`[ERROR] ${message}`),
            },
        },
        { getProxyUrl },
    );

    if (!useJsonl) appendFileSync(outputPath, '\n]\n', 'utf-8');
    console.log(`Saved ${savedCount} result(s) to ${outputPath}`);

    const summary: RunSummary = {
        totalPushed: savedCount,
        requestsMade: client.totalRequests,
        spendingLimitReached: false,
        stoppedReason: savedCount >= normalized.maxItems ? (paywall.limited ? 'free_tier_limit' : 'max_items') : 'completed',
        paywall: {
            detected: paywall.detected,
            isPaying: paywall.isPaying,
            pricingTier: paywall.pricingTier,
            blocked: false,
            limited: paywall.limited,
            freeTierMaxItems: paywall.freeTierMaxItems,
        },
        errors: [],
    };
    console.log(`OUTPUT: ${JSON.stringify(summary, null, 2)}`);
    if (paywall.limited) {
        console.log('Free tier limit reached — results were capped. Upgrade to a paid Apify plan for full, unlimited data.');
    }

    return 0;
}

function writeFileSyncEmpty(outputPath: string, useJsonl: boolean): void {
    appendFileSync(outputPath, useJsonl ? '' : '[\n', { flag: 'w' });
}

main()
    .then((code) => process.exit(code))
    .catch((error) => {
        console.error(error);
        process.exit(1);
    });
