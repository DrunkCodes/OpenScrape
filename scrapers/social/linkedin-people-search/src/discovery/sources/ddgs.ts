import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import type { LinkedInKind } from '../extract.js';
import { normalizeLinkedInUrl } from '../extract.js';

const execFileAsync = promisify(execFile);

function resolveBridgeScript(): string {
    const here = dirname(fileURLToPath(import.meta.url));
    const candidates = [
        resolve(here, '..', 'scripts', 'ddgs_search.py'),
        resolve(process.cwd(), 'src', 'discovery', 'scripts', 'ddgs_search.py'),
        resolve(process.cwd(), 'dist', 'discovery', 'scripts', 'ddgs_search.py'),
    ];
    for (const p of candidates) {
        if (existsSync(p)) return p;
    }
    throw new Error('ddgs_search.py not found — run npm run build');
}

export interface DdgsSearchOptions {
    query: string;
    kind: LinkedInKind;
    proxyUrl?: string;
    /** Comma-separated ddgs backends: bing, brave, duckduckgo, google, etc. */
    backend?: string;
    maxResults?: number;
    pages?: number;
    timeoutMs?: number;
    log?: (message: string) => void;
    /** Return all result URLs instead of filtering to LinkedIn only. */
    rawUrls?: boolean;
}

/**
 * Metasearch via deedy5/ddgs — reverse-engineered Bing/Brave/DDG backends.
 * Returns normalized LinkedIn URLs. Requires: pip install ddgs
 */
export async function searchViaDdgs(options: DdgsSearchOptions): Promise<{ urls: string[]; ms: number }> {
    const t0 = Date.now();
    const backend = options.backend ?? 'bing,brave';
    const maxResults = options.maxResults ?? 20;
    const pages = options.pages ?? 1;
    const timeoutMs = options.timeoutMs ?? 45_000;
    const proxy = options.proxyUrl ?? '-';

    try {
        const { stdout } = await execFileAsync(
            process.platform === 'win32' ? 'python' : 'python3',
            [resolveBridgeScript(), proxy, options.query, backend, String(maxResults), String(pages)],
            { timeout: timeoutMs, maxBuffer: 4 * 1024 * 1024 },
        );
        const hrefs = JSON.parse(stdout.trim()) as string[];
        const urls = options.rawUrls
            ? hrefs.filter((h) => /^https?:\/\//i.test(h))
            : hrefs
                  .map((h) => normalizeLinkedInUrl(h, options.kind))
                  .filter((u): u is string => Boolean(u));
        const unique = [...new Set(urls)];
        const ms = Date.now() - t0;
        return { urls: unique, ms };
    } catch (error) {
        const ms = Date.now() - t0;
        /* DDGS unavailable — caller falls back to native search */
        return { urls: [], ms };
    }
}
