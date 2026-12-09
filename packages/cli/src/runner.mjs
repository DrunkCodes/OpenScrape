import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';

const __dirname = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(__dirname, '..', '..', '..');
export const CATALOG_PATH = resolve(REPO_ROOT, 'catalog.json');

export function loadCatalog() {
  if (!existsSync(CATALOG_PATH)) {
    throw new Error(`catalog.json not found at ${CATALOG_PATH}. Run "npm run catalog:generate" first.`);
  }
  return JSON.parse(readFileSync(CATALOG_PATH, 'utf-8'));
}

export function listScrapers({ category, query } = {}) {
  const catalog = loadCatalog();
  let items = catalog.scrapers ?? [];

  if (category) {
    const catLower = category.toLowerCase();
    items = items.filter(
      (s) =>
        s.category.toLowerCase() === catLower ||
        s.categoryLabel.toLowerCase().includes(catLower),
    );
  }

  if (query) {
    const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
    items = items.filter((s) => {
      const haystack = [
        s.slug,
        s.name,
        s.category,
        s.categoryLabel,
        s.description,
        ...(s.tags ?? []),
        ...(s.inputKeys ?? []),
      ]
        .join(' ')
        .toLowerCase();
      return tokens.every((t) => haystack.includes(t));
    });
  }

  return items;
}

export function getScraper(slug) {
  const catalog = loadCatalog();
  const normalized = slug.trim().toLowerCase();
  return (catalog.scrapers ?? []).find(
    (s) => s.slug === normalized || s.name.toLowerCase() === normalized,
  );
}

export function getScraperSchema(slug) {
  const scraper = getScraper(slug);
  if (!scraper) {
    throw new Error(`Unknown scraper "${slug}". Run "openscrape list" to see all available scrapers.`);
  }
  const schemaPath = scraper.schemaPath ? resolve(REPO_ROOT, scraper.schemaPath) : null;
  if (!schemaPath || !existsSync(schemaPath)) {
    return {
      title: scraper.name,
      description: scraper.description,
      type: 'object',
      properties: {},
      note: 'No formal JSON schema file found for this scraper. Check its README.md for input parameters.',
    };
  }
  return JSON.parse(readFileSync(schemaPath, 'utf-8'));
}

export function loadDotenvFile(envPath, targetEnv) {
  if (!existsSync(envPath)) return;
  for (const line of readFileSync(envPath, 'utf-8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#') || !trimmed.includes('=')) continue;
    const eqIndex = trimmed.indexOf('=');
    const key = trimmed.slice(0, eqIndex).trim();
    const value = trimmed.slice(eqIndex + 1).trim().replace(/^['"]|['"]$/g, '');
    if (key && !(key in targetEnv)) {
      targetEnv[key] = value;
    }
  }
}

export function buildProxyEnv(baseEnv, { proxy, country } = {}) {
  const env = { ...baseEnv };
  loadDotenvFile(resolve(process.cwd(), '.env'), env);
  loadDotenvFile(resolve(REPO_ROOT, '.env'), env);

  const effectiveProxy = proxy || env.PROXY_URL;
  if (effectiveProxy) {
    env.PROXY_URL = effectiveProxy;
    try {
      const parsed = new URL(effectiveProxy);
      env.PROXY_HOST = parsed.hostname;
      env.PROXY_PORT = parsed.port || (parsed.protocol === 'https:' ? '443' : '80');
      if (parsed.username) env.PROXY_USERNAME = decodeURIComponent(parsed.username);
      if (parsed.password) env.PROXY_PASSWORD = decodeURIComponent(parsed.password);
    } catch {
      // Allow non-URL proxy strings if a custom format is provided
    }
  }

  if (country) {
    env.PROXY_COUNTRY = country.toLowerCase();
  }

  return env;
}

function findTsxExecutable(scraperDir) {
  const candidates = [
    resolve(scraperDir, 'node_modules', 'tsx', 'dist', 'cli.mjs'),
    resolve(REPO_ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs'),
  ];
  for (const c of candidates) {
    if (existsSync(c)) return { cmd: process.execPath, prefixArgs: [c] };
  }
  return {
    cmd: process.platform === 'win32' ? 'npx.cmd' : 'npx',
    prefixArgs: ['--yes', 'tsx'],
  };
}

export function ensureScraperInstalled(scraperDir, { autoInstall = true, log } = {}) {
  const nm = resolve(scraperDir, 'node_modules');
  if (existsSync(nm)) return;
  if (!autoInstall) {
    throw new Error(
      `Dependencies not installed for ${scraperDir}. Run "npm install" inside that directory or pass --auto-install.`,
    );
  }
  log?.(`[openscrape] Installing dependencies in ${scraperDir} (one-time setup)...`);
  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const res = spawnSync(npmCmd, ['install', '--no-audit', '--no-fund'], {
    cwd: scraperDir,
    stdio: 'pipe',
    encoding: 'utf-8',
  });
  if (res.status !== 0) {
    throw new Error(`npm install failed in ${scraperDir}:\n${res.stderr || res.stdout}`);
  }
}

export async function runScraper({
  slug,
  input = {},
  proxy,
  country,
  useProxy,
  outputFile,
  autoInstall = true,
  captureOutput = false,
  onLog,
}) {
  const scraper = getScraper(slug);
  if (!scraper) {
    throw new Error(`Unknown scraper "${slug}". Run "openscrape list" to see all available scrapers.`);
  }

  const scraperDir = resolve(REPO_ROOT, scraper.path);
  ensureScraperInstalled(scraperDir, { autoInstall, log: onLog });

  const env = buildProxyEnv(process.env, { proxy, country });
  const hasProxy = Boolean(env.PROXY_URL || (env.PROXY_HOST && env.PROXY_PORT));
  const effectiveUseProxy = useProxy !== undefined ? useProxy : hasProxy;

  const tmpDir = resolve(REPO_ROOT, '.openscrape-tmp');
  mkdirSync(tmpDir, { recursive: true });
  const runId = randomUUID().slice(0, 8);
  const tmpInputPath = resolve(tmpDir, `${scraper.slug}-${runId}.input.json`);
  const resolvedOut = outputFile
    ? isAbsolute(outputFile)
      ? outputFile
      : resolve(process.cwd(), outputFile)
    : resolve(tmpDir, `${scraper.slug}-${runId}.output.json`);

  mkdirSync(dirname(resolvedOut), { recursive: true });

  const payload = {
    useProxy: effectiveUseProxy,
    outputFile: resolvedOut,
    ...input,
  };

  writeFileSync(tmpInputPath, JSON.stringify(payload, null, 2), 'utf-8');

  const entry = resolve(scraperDir, scraper.entrypoint);
  const { cmd, prefixArgs } = findTsxExecutable(scraperDir);

  env.LOCAL_INPUT = tmpInputPath;

  const childArgs = [...prefixArgs, entry];
  const stdoutChunks = [];
  const stderrChunks = [];

  try {
    const exitCode = await new Promise((resolvePromise, rejectPromise) => {
      const child = spawn(cmd, childArgs, {
        cwd: scraperDir,
        env,
        stdio: captureOutput ? ['pipe', 'pipe', 'pipe'] : ['inherit', 'pipe', 'pipe'],
      });

      child.stdout.on('data', (chunk) => {
        const text = chunk.toString('utf-8');
        stdoutChunks.push(text);
        if (!captureOutput) process.stderr.write(text);
        else onLog?.(text);
      });

      child.stderr.on('data', (chunk) => {
        const text = chunk.toString('utf-8');
        stderrChunks.push(text);
        if (!captureOutput) process.stderr.write(text);
        else onLog?.(text);
      });

      child.on('error', rejectPromise);
      child.on('close', (code) => resolvePromise(code ?? 1));
    });

    let items = [];
    if (existsSync(resolvedOut)) {
      const raw = readFileSync(resolvedOut, 'utf-8').trim();
      if (raw) {
        if (resolvedOut.endsWith('.jsonl')) {
          items = raw
            .split(/\r?\n/)
            .filter(Boolean)
            .map((line) => JSON.parse(line));
        } else {
          const parsed = JSON.parse(raw);
          items = Array.isArray(parsed) ? parsed : [parsed];
        }
      }
    }

    return {
      ok: exitCode === 0,
      exitCode,
      scraper: scraper.slug,
      outputFile: outputFile ? resolvedOut : null,
      count: items.length,
      items,
      stdout: stdoutChunks.join(''),
      stderr: stderrChunks.join(''),
    };
  } finally {
    if (existsSync(tmpInputPath)) {
      rmSync(tmpInputPath, { force: true });
    }
    if (!outputFile && existsSync(resolvedOut)) {
      rmSync(resolvedOut, { force: true });
    }
  }
}
