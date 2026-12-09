/**
 * Local testing entry point.
 * Run: npm run start:local
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ProxyConfiguration } from 'crawlee';
import { resolveCaptchaApiKey } from './config/captcha.js';
import type { ActorInput, DatasetRecord, LocalRunOptions } from './types.js';
import { runActor } from './runner.js';
import { AmazonHttpClient } from './utils/httpClient.js';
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
    const { useProxy = true, headless = true, outputFile = 'output/local_results.json', ...input } = actorInput;

    let proxyConfiguration: ProxyConfiguration | undefined;
    if (useProxy) {
        const config = readProxyEnv();
        if (config) {
            const countryCode = (input.country ?? input.searchCountry ?? input.detailsCountry ?? 'US').toLowerCase();
            config.country = countryCode;
            process.env.PROXY_COUNTRY = countryCode;
            console.log(`Proxy: ${describeProxyRouting(config)}`);
            const proxyUrls = buildRotatingProxyUrls(config);
            console.log(`Using proxy pool: ${config.host}:${config.port} (${proxyUrls.length} sessions)`);
            proxyConfiguration = new ProxyConfiguration({ proxyUrls });
        } else {
            console.warn('useProxy is true but PROXY_HOST/PROXY_PORT are not set — running without proxy');
        }
    }

    const twoCaptchaApiKey = resolveCaptchaApiKey();
    if (twoCaptchaApiKey) {
        console.log('2Captcha solving enabled (TWOCAPTCHA_API_KEY configured)');
    }

    const client = new AmazonHttpClient({
        proxyConfiguration,
        headless,
        twoCaptchaApiKey,
        log: (msg) => console.log(msg),
    });
    const collected: DatasetRecord[] = [];

    await runActor(
        input,
        client,
        async (record: DatasetRecord) => {
            collected.push(record);
        },
        {
            info: (msg) => console.log(`[INFO] ${msg}`),
            warning: (msg) => console.warn(`[WARN] ${msg}`),
            error: (msg) => console.error(`[ERROR] ${msg}`),
        },
    );

    const outputPath = resolve(PROJECT_ROOT, outputFile);
    mkdirSync(dirname(outputPath), { recursive: true });
    writeFileSync(outputPath, JSON.stringify(collected, null, 2), 'utf-8');
    console.log(`Saved ${collected.length} result(s) to ${outputPath}`);

    return 0;
}

main()
    .then((code) => process.exit(code))
    .catch((error) => {
        console.error(error);
        process.exit(1);
    });
