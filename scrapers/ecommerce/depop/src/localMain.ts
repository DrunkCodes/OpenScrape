/**
 * Local testing entry point.
 * Run: npm run start:local
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runActor } from './runner.js';
import type { ActorInput, DatasetRecord, LocalRunOptions } from './types.js';
import { DepopClient } from './utils/depopClient.js';
import { ClearanceProvider } from './utils/clearanceProvider.js';
import { buildRotatingProxyUrls, describeProxyRouting, readProxyEnv } from './utils/proxy.js';
import { safeFatalMessage } from './utils/safeLog.js';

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
    if (useProxy) {
        const config = readProxyEnv();
        if (config) {
            const countryCode = (input.country ?? 'US').toString().toLowerCase();
            config.country = countryCode === 'uk' ? 'gb' : countryCode;
            process.env.PROXY_COUNTRY = config.country;
            console.log(describeProxyRouting(config));
            proxyUrls = buildRotatingProxyUrls(config);
            console.log('Connection pool ready');
        } else {
            console.warn('Proxy not configured — running with default connection');
        }
    }

    // Keep each session on one exit IP so throttling and clearance stay attached to it.
    const sessionUrls = new Map<string, string>();
    const getProxyUrl = async (sessionId?: string): Promise<string | undefined> => {
        if (!proxyUrls.length) return undefined;
        const key = sessionId ?? `anon-${sessionUrls.size}`;
        const existing = sessionUrls.get(key);
        if (existing) return existing;
        const url = proxyUrls[sessionUrls.size % proxyUrls.length];
        sessionUrls.set(key, url);
        return url;
    };

    const countryRaw = (input.country ?? 'US').toString().toUpperCase();
    const country = (countryRaw === 'UK' || countryRaw === 'AU' ? countryRaw : 'US') as 'US' | 'UK' | 'AU';

    const hybridDisabled = process.env.HYBRID_FETCH === '0' || process.env.BROWSER_FETCH === '0';
    const warmup = !hybridDisabled
        ? new ClearanceProvider({
              getProxyUrl,
              country,
              log: (message) => console.log(`[INFO] ${message}`),
          })
        : null;

    const client = new DepopClient({
        getProxyUrl,
        country,
        getClearance: warmup ? (sessionId, proxyUrl) => warmup.get(sessionId, proxyUrl) : undefined,
        invalidateClearance: warmup ? (sessionId) => warmup.invalidate(sessionId) : undefined,
        log: (message) => console.log(message),
    });

    const outputPath = resolve(PROJECT_ROOT, outputFile);
    mkdirSync(dirname(outputPath), { recursive: true });
    let savedCount = 0;
    const useJsonl = outputFile.endsWith('.jsonl');
    writeFileSync(outputPath, useJsonl ? '' : '[\n', 'utf-8');

    const result = await runActor(
        input,
        client,
        async (record: DatasetRecord) => {
            // Stream to disk one row at a time (local PPE always continues)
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

    await warmup?.close();

    if (!useJsonl) appendFileSync(outputPath, '\n]\n', 'utf-8');
    console.log(`Saved ${savedCount} result(s) to ${outputPath}`);
    if (result.paywall?.detected) {
        const tier = result.paywall.pricingTier ?? 'n/a';
        console.log(`Paywall: ${result.paywall.isPaying ? 'paying' : 'free'} (tier ${tier})`);
    }
    if (result.spendingLimitReached) {
        console.log('Spending limit reached during run');
    }
    return 0;
}

main()
    .then((code) => process.exit(code))
    .catch((error) => {
        console.error(`[ERROR] ${safeFatalMessage(error)}`);
        process.exit(1);
    });
