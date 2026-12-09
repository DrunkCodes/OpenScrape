/**
 * Local testing entry point.
 * Run: npm run start:local
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RedditAuthManager } from './auth/redditAuth.js';
import type { CursorBackend, CursorMap } from './cursor.js';
import { runActor } from './runner.js';
import type { ActorInput, DatasetRecord, LocalRunOptions } from './types.js';
import { RedditClient } from './utils/redditClient.js';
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
        throw new Error(`Missing ${path}. Copy local.input.example.json to local.input.json.`);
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
            config.country = process.env.PROXY_COUNTRY?.trim().toLowerCase() || 'us';
            console.log(`Proxy: ${describeProxyRouting(config)}`);
            proxyUrls = buildRotatingProxyUrls(config);
            console.log(`Using proxy pool: ${config.host}:${config.port} (${proxyUrls.length} sessions)`);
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

    const auth = new RedditAuthManager({
        getProxyUrl,
        redditClientId: input.redditClientId,
        redditClientSecret: input.redditClientSecret,
        log: (message) => console.log(message),
    });

    const client = new RedditClient({
        auth,
        getProxyUrl,
        log: (message) => console.log(message),
    });

    const collected: DatasetRecord[] = [];
    const cursorPath = resolve(PROJECT_ROOT, 'output/cursors.json');
    const cursorBackend: CursorBackend = {
        load: async () => {
            if (!existsSync(cursorPath)) return null;
            try {
                return JSON.parse(readFileSync(cursorPath, 'utf-8')) as CursorMap;
            } catch {
                return null;
            }
        },
        save: async (map) => {
            mkdirSync(dirname(cursorPath), { recursive: true });
            writeFileSync(cursorPath, JSON.stringify(map, null, 2), 'utf-8');
        },
    };

    await runActor(
        input,
        client,
        async (record: DatasetRecord) => {
            collected.push(record);
            return true;
        },
        {
            info: (message) => console.log(`[INFO] ${message}`),
            warning: (message) => console.warn(`[WARN] ${message}`),
            error: (message) => console.error(`[ERROR] ${message}`),
        },
        cursorBackend,
    );

    const outputPath = resolve(PROJECT_ROOT, outputFile);
    mkdirSync(dirname(outputPath), { recursive: true });
    writeFileSync(outputPath, JSON.stringify(collected, null, 2), 'utf-8');

    const mentions = collected.filter((r) => r.featureType === 'mention').length;
    const buckets = collected.filter((r) => r.featureType === 'trend_bucket').length;
    console.log(`Saved ${collected.length} result(s) — ${mentions} mention(s), ${buckets} trend bucket(s) → ${outputPath}`);

    return 0;
}

main()
    .then((code) => process.exit(code))
    .catch((error) => {
        console.error(error);
        process.exit(1);
    });
