/**
 * Local testing entry point.
 * Run: npm run start:local
 *
 * Reads .env for proxy config and local.input.json for the actor input,
 * writes streaming NDJSON to output/local_results.ndjson.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, resolveDir } from './localFs.js';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runActor } from './runner.js';
import type { ActorInput, LawyerRecord } from './types.js';
import { HttpClient } from './utils/client.js';
import { ProxyManager } from './utils/proxy.js';
import { readProxyEnv, describeProxyRouting } from './utils/envProxy.js';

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

function loadInput(path: string): ActorInput {
    if (!existsSync(path)) {
        throw new Error(`Missing ${path}. Create local.input.json from local.input.example.json.`);
    }
    return JSON.parse(readFileSync(path, 'utf-8'));
}

async function main(): Promise<number> {
    loadDotenv();

    const inputPath = process.env.LOCAL_INPUT ?? DEFAULT_INPUT;
    const input = loadInput(inputPath);

    const envConfig = readProxyEnv();
    if (!envConfig) {
        console.error('Proxy is required locally — set PROXY_HOST/PROXY_PORT in .env (see .env.example).');
        return 1;
    }
    console.log(describeProxyRouting(envConfig));

    const proxyManager = new ProxyManager(envConfig);
    let runSession = proxyManager.generateSessionId();
    const client = new HttpClient({
        getProxyUrl: async () => proxyManager.buildProxyUrl(runSession),
        rotateSession: () => {
            runSession = proxyManager.generateSessionId();
        },
        // Local-dev convenience only: a bad spell on the pool can be routed
        // around so a local run still completes. The platform never does this.
        directFallback: true,
        log: (message) => console.log(message),
    });

    const outputPath = resolve(PROJECT_ROOT, 'output/local_results.ndjson');
    mkdirSync(resolveDir(outputPath), { recursive: true });
    let savedCount = 0;

    const summary = await runActor(
        input,
        { client, proxyManager },
        async (record: LawyerRecord) => {
            appendFileSync(outputPath, `${JSON.stringify(record)}\n`, 'utf-8');
            savedCount += 1;
            return true;
        },
        {
            info: (message) => console.log(`[INFO] ${message}`),
            warning: (message) => console.warn(`[WARN] ${message}`),
            error: (message) => console.error(`[ERROR] ${message}`),
        },
    );

    console.log(`Saved ${savedCount} result(s) to ${outputPath}`);
    console.log(`Collection diagnostics — ${client.describeStats()}`);
    console.log(`Summary: ${JSON.stringify(summary)}`);
    return 0;
}

main()
    .then((code) => process.exit(code))
    .catch((error) => {
        console.error(error instanceof Error ? error.message : String(error));
        process.exit(1);
    });
