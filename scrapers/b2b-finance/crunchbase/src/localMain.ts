/**
 * Local testing entry point.
 * Run: npm run start:local
 *
 * Proxy credentials come from .env (PROXY_HOST / PROXY_PORT / PROXY_USERNAME /
 * PROXY_PASSWORD / PROXY_COUNTRY) — never commit them.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runActor } from './runner.js';
import type { ActorInput, FundingRecord, LocalRunOptions } from './types.js';
import { NewsClient } from './utils/newsClient.js';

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

interface LocalProxyConfig {
    host: string;
    port: string;
    username?: string;
    password?: string;
    country?: string;
}

function readProxyEnv(): LocalProxyConfig | null {
    const host = process.env.PROXY_HOST?.trim();
    const port = process.env.PROXY_PORT?.trim();
    if (!host || !port) return null;
    return {
        host,
        port,
        username: process.env.PROXY_USERNAME?.trim() || undefined,
        password: process.env.PROXY_PASSWORD?.trim() || undefined,
        country: process.env.PROXY_COUNTRY?.trim().toLowerCase() || 'us',
    };
}

/** DataImpulse-style username suffixes: country routing + sticky session. */
function buildProxyUrl(config: LocalProxyConfig, sessionId: string): string | undefined {
    let username = config.username;
    if (username && config.country) {
        if (!username.includes('__cr.')) username = `${username}__cr.${config.country}`;
    }
    if (username) {
        const base = username.replace(/__sessid\.[A-Za-z0-9_-]+/g, '');
        username = `${base}__sessid.${sessionId}`;
    }
    if (username && config.password) {
        return `http://${encodeURIComponent(username)}:${encodeURIComponent(config.password)}@${config.host}:${config.port}`;
    }
    return `http://${config.host}:${config.port}`;
}

async function main(): Promise<number> {
    loadDotenv();

    const inputPath = process.env.LOCAL_INPUT ?? DEFAULT_INPUT;
    const { useProxy = true, outputFile = 'output/local_results.json', ...input } = loadInput(inputPath);

    const sessions = Array.from({ length: 6 }, () =>
        `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`);
    let sessionIndex = 0;
    const config = useProxy ? readProxyEnv() : null;

    const client = new NewsClient({
        proxy: config
            ? {
                getProxyUrl: async () => {
                    const url = buildProxyUrl(config, sessions[sessionIndex % sessions.length]);
                    sessionIndex += 1;
                    return url;
                },
            }
            : null,
        log: (message) => console.log(message),
    });

    if (config) {
        console.log('Proxy pool ready (US routing, rotating sessions).');
    } else if (useProxy) {
        console.warn('useProxy is true but PROXY_HOST/PROXY_PORT are not set — running without proxy');
    }

    const outputPath = resolve(PROJECT_ROOT, outputFile);
    mkdirSync(dirname(outputPath), { recursive: true });
    let savedCount = 0;
    const useJsonl = outputFile.endsWith('.jsonl');
    writeFileSync(outputPath, useJsonl ? '' : '[\n', 'utf-8');

    const summary = await runActor(
        input,
        client,
        async (record: FundingRecord) => {
            if (useJsonl) {
                appendFileSync(outputPath, `${JSON.stringify(record)}\n`, 'utf-8');
            } else {
                const prefix = savedCount === 0 ? '' : ',\n';
                appendFileSync(outputPath, `${prefix}${JSON.stringify(record, null, 2)}`, 'utf-8');
            }
            savedCount += 1;
        },
        {
            info: (message) => console.log(`[INFO] ${message}`),
            warning: (message) => console.warn(`[WARN] ${message}`),
            error: (message) => console.error(`[ERROR] ${message}`),
        },
    );

    if (!useJsonl) appendFileSync(outputPath, '\n]\n', 'utf-8');
    console.log(`Saved ${savedCount} result(s) to ${outputFile}`);
    console.log('Run summary:', JSON.stringify(summary, null, 2));

    return 0;
}

main()
    .then((code) => process.exit(code))
    .catch((error) => {
        console.error(error instanceof Error ? error.message : String(error));
        process.exit(1);
    });
