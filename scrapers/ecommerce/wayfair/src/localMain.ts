/**
 * Local entry for Wayfair Real-Time Data.
 * npm run start:local
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ProxyConfiguration } from 'crawlee';
import type { DatasetRecord } from './types.js';
import { runActor } from './runner.js';
import { WayfairHttpClient } from './utils/httpClient.js';
import { buildRotatingProxyUrls, readProxyEnv } from './utils/proxy.js';

const PROJECT_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const DEFAULT_INPUT = resolve(PROJECT_ROOT, 'local.input.json');

function loadDotenv() {
  const envPath = resolve(PROJECT_ROOT, '.env');
  if (!existsSync(envPath)) return;
  for (const line of readFileSync(envPath, 'utf-8').split(/\r?\n/)) {
    const [k, ...rest] = line.trim().split('=');
    if (k && !k.startsWith('#')) process.env[k] = rest.join('=').replace(/^['"]|['"]$/g, '');
  }
}

async function main() {
  loadDotenv();
  const actorInput = JSON.parse(readFileSync(process.env.LOCAL_INPUT || DEFAULT_INPUT, 'utf-8'));
  const { useProxy = true, headless = true, outputFile = 'output/local_results.json', ...input } = actorInput;

  let proxyConfiguration: ProxyConfiguration | undefined;
  if (useProxy) {
    const cfg = readProxyEnv();
    if (cfg) {
      cfg.country = (input.country || 'US').toLowerCase();
      console.log('Using proxy pool for Wayfair');
      proxyConfiguration = new ProxyConfiguration({ proxyUrls: buildRotatingProxyUrls(cfg) });
    }
  }

  const client = new WayfairHttpClient({ proxyConfiguration, headless, twoCaptchaApiKey: process.env.TWOCAPTCHA_API_KEY, log: console.log });

  const collected: DatasetRecord[] = [];
  await runActor(input, client, async (r: DatasetRecord) => { collected.push(r); }, { info: console.log, warning: console.warn, error: console.error });

  const out = resolve(PROJECT_ROOT, outputFile);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(collected, null, 2));
  console.log(`Saved ${collected.length} results to ${out}`);
}

main().catch(e => { console.error(e); process.exit(1); });
