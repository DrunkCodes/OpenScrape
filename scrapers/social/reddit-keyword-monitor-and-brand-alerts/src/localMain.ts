/**
 * Local testing entry point.
 * Run: npm run start:local
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RedditAuthManager } from './auth/redditAuth.js';
import { runKeywordMonitor } from './features/keywordMonitor.js';
import { normalizeInput, validateInput } from './normalizeInput.js';
import type { ActorInput, DatasetRecord, LocalRunOptions } from './types.js';
import { buildRotatingProxyUrls, describeProxyRouting, readProxyEnv } from './utils/proxy.js';
import { compareFullnames } from './utils/fields.js';
import { CursorStore, NullCursorStore } from './utils/stateStore.js';
import { RedditClient } from './utils/redditClient.js';

const PROJECT_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const DEFAULT_INPUT = resolve(PROJECT_ROOT, 'local.input.json');
const LOCAL_STATE_DIR = resolve(PROJECT_ROOT, 'output', 'state');

class LocalCursorStore extends CursorStore {
    override async init(): Promise<void> {
        mkdirSync(LOCAL_STATE_DIR, { recursive: true });
    }

    override async getCursor(subreddit: string, stream: 'posts' | 'comments'): Promise<string> {
        const path = resolve(LOCAL_STATE_DIR, `cursor_${subreddit.toLowerCase()}_${stream}.txt`);
        if (!existsSync(path)) return '';
        return readFileSync(path, 'utf-8').trim();
    }

    override async updateCursor(subreddit: string, stream: 'posts' | 'comments', fullname: string): Promise<void> {
        const existing = await this.getCursor(subreddit, stream);
        if (existing && compareFullnames(fullname, existing) <= 0) return;

        const path = resolve(LOCAL_STATE_DIR, `cursor_${subreddit.toLowerCase()}_${stream}.txt`);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, fullname, 'utf-8');
    }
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

    const inputPath = process.env.LOCAL_INPUT ?? DEFAULT_INPUT;
    const actorInput = loadInput(inputPath);
    const { useProxy = true, outputFile = 'output/local_results.json', ...rawInput } = actorInput;
    const input = normalizeInput(rawInput);

    const validationError = validateInput(input);
    if (validationError) {
        console.warn(validationError);
        return 0;
    }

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

    const cursorStore =
        input.runMode === 'scheduled_monitor' ? new LocalCursorStore() : new NullCursorStore();
    await cursorStore.init();

    const collected: DatasetRecord[] = [];

    await runKeywordMonitor(
        input,
        client,
        {
            pushData: async (record: DatasetRecord) => {
                collected.push(record);
                return true;
            },
            log: {
                info: (message) => console.log(`[INFO] ${message}`),
                warning: (message) => console.warn(`[WARN] ${message}`),
                error: (message) => console.error(`[ERROR] ${message}`),
            },
        },
        cursorStore,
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
