/**
 * Local testing entry point.
 * Run: npm run start:local
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getInitialGatewayCountry, isGatewayCountryCode } from './config/gatewayLocales.js';
import type { ActorInput, DatasetRecord, LocalRunOptions } from './types.js';
import { runActor } from './runner.js';
import { YelpClient } from './utils/yelpClient.js';
import { requireProxyEnv } from './utils/proxy.js';

const PROJECT_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const DEFAULT_INPUT = resolve(PROJECT_ROOT, 'local.input.json');

function resolveInputPath(): string {
    const arg = process.argv[2] ?? process.env.INPUT_FILE ?? process.env.LOCAL_INPUT;
    if (!arg) return DEFAULT_INPUT;
    return resolve(PROJECT_ROOT, arg);
}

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

    const inputPath = resolveInputPath();
    const actorInput = loadInput(inputPath);
    const { useProxy, outputFile = 'output/local_results.json', ...input } = actorInput;

    if (useProxy === false) {
        console.warn('WARNING: useProxy=false in input is ignored — local runs always require proxy.');
    }

    const config = requireProxyEnv();
    const dataLocale = input.locale ?? 'US';
    const accessLocale = isGatewayCountryCode(input.accessLocale)
        ? (input.accessLocale as string)
        : getInitialGatewayCountry();
    console.log(`Target locale: ${dataLocale}`);

    const client = new YelpClient({
        locale: dataLocale,
        accessLocale,
        proxyConfig: config,
        log: (msg) => console.log(msg),
    });
    const collected: DatasetRecord[] = [];

    await runActor(
        input,
        client,
        async (record: DatasetRecord) => {
            collected.push(record);
            return true;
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
