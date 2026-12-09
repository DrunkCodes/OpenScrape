import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runActor } from './runner.js';
import type { ActorInput } from './types.js';
import { EtsyClient } from './utils/etsyClient.js';
import { readProxyEnv } from './utils/proxy.js';
import { safeErrorMessage } from './utils/safeLog.js';
const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
export function loadLocalEnvironment(): void {
    const path = resolve(root, '.env'); if (!existsSync(path)) return;
    for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
        const match = line.match(/^([A-Z_]+)=(.*)$/); if (match) process.env[match[1]] ??= match[2].trim().replace(/^['"]|['"]$/g, '');
    }
}
async function main(): Promise<void> {
    loadLocalEnvironment();
    const inputPath = resolve(root, process.env.LOCAL_INPUT ?? (existsSync(resolve(root, 'local.input.json')) ? 'local.input.json' : 'local.input.example.json'));
    const input = JSON.parse(readFileSync(inputPath, 'utf8')) as ActorInput;
    const output = resolve(root, process.env.LOCAL_OUTPUT_DIR ?? 'output'); mkdirSync(output, { recursive: true });
    const rows = resolve(output, 'local_results.jsonl'); writeFileSync(rows, '');
    const started = performance.now();
    const client = new EtsyClient({ getProxyUrl: async () => readProxyEnv(input.country) });
    const summary = await runActor(input, client, async (row) => { appendFileSync(rows, `${JSON.stringify(row)}\n`); return true; }, {
        info: (message) => console.log(`[INFO] ${message}`), warning: (message) => console.warn(`[WARN] ${message}`), error: (message) => console.error(`[ERROR] ${message}`),
    });
    writeFileSync(resolve(output, 'OUTPUT.json'), JSON.stringify(summary, null, 2));
    console.log(`Saved ${summary.totalPushed} result(s).`);
    console.log(`Paywall: ${JSON.stringify(summary.paywall)}`);
    console.log(`Elapsed: ${((performance.now() - started) / 1000).toFixed(3)} seconds. Peak RSS: ${(process.resourceUsage().maxRSS / 1024).toFixed(1)} MB.`);
    if (summary.failedTasks) process.exitCode = 1;
}
main().catch((error) => { console.error(`[ERROR] ${safeErrorMessage(error)}`); process.exitCode = 1; });
