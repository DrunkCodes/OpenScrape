import { gotScraping, type OptionsInit } from 'got-scraping';
import type { LinkedInKind } from '../extract.js';
import { extractLinkedInUrls, isBlockedResponse } from '../extract.js';

export interface EngineFetchContext {
    getProxyUrl?: () => Promise<string | undefined>;
    log?: (message: string) => void;
    timeoutMs?: number;
}

export interface EngineResult {
    engine: string;
    query: string;
    urls: string[];
    status: number;
    blocked: boolean;
    ms: number;
}

const BROWSER_HEADERS = {
    'Accept-Language': 'en-US,en;q=0.9',
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Cache-Control': 'no-cache',
};

async function fetchHtml(
    ctx: EngineFetchContext,
    _label: string,
    options: OptionsInit,
): Promise<{ status: number; html: string; ms: number }> {
    const t0 = Date.now();
    const proxyUrl = await ctx.getProxyUrl?.();
    const response = await gotScraping({
        ...options,
        proxyUrl,
        responseType: 'text',
        throwHttpErrors: false,
        timeout: { request: ctx.timeoutMs ?? 18_000 },
        retry: { limit: 0 },
        headers: { ...BROWSER_HEADERS, ...(options.headers as Record<string, string> | undefined) },
    });
    const html = String(response.body ?? '');
    const ms = Date.now() - t0;
    // Routine fetch metrics omitted from actor logs.
    return { status: response.statusCode, html, ms };
}

function result(
    engine: string,
    query: string,
    kind: LinkedInKind,
    status: number,
    html: string,
    ms: number,
): EngineResult {
    const urls = extractLinkedInUrls(html, kind);
    return {
        engine,
        query,
        urls,
        status,
        blocked: isBlockedResponse(status, html),
        ms,
    };
}

export async function searchBrave(
    ctx: EngineFetchContext,
    query: string,
    kind: LinkedInKind,
    page = 0,
): Promise<EngineResult> {
    const { status, html, ms } = await fetchHtml(ctx, `brave:p${page}`, {
        url: 'https://search.brave.com/search',
        searchParams: { q: query, source: 'web', offset: String(page * 20) },
        headers: { Referer: 'https://search.brave.com/' },
    });
    return result('brave', query, kind, status, html, ms);
}

export async function searchBing(
    ctx: EngineFetchContext,
    query: string,
    kind: LinkedInKind,
    page = 0,
): Promise<EngineResult> {
    const { status, html, ms } = await fetchHtml(ctx, `bing:p${page}`, {
        url: 'https://www.bing.com/search',
        searchParams: { q: query, count: '50', setlang: 'en-US', first: String(1 + page * 10) },
    });
    return result('bing', query, kind, status, html, ms);
}

export async function searchDuckDuckGoHtml(
    ctx: EngineFetchContext,
    query: string,
    kind: LinkedInKind,
): Promise<EngineResult> {
    const { status, html, ms } = await fetchHtml(ctx, 'ddg-html', {
        url: 'https://html.duckduckgo.com/html/',
        method: 'POST',
        form: { q: query, b: '' },
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Referer: 'https://html.duckduckgo.com/' },
    });
    return result('duckduckgo', query, kind, status, html, ms);
}

export async function searchDuckDuckGoLite(
    ctx: EngineFetchContext,
    query: string,
    kind: LinkedInKind,
): Promise<EngineResult> {
    const { status, html, ms } = await fetchHtml(ctx, 'ddg-lite', {
        url: 'https://lite.duckduckgo.com/lite/',
        method: 'POST',
        form: { q: query },
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Referer: 'https://lite.duckduckgo.com/' },
    });
    return result('duckduckgo-lite', query, kind, status, html, ms);
}

export async function searchGoogle(
    ctx: EngineFetchContext,
    query: string,
    kind: LinkedInKind,
    page = 0,
): Promise<EngineResult> {
    const { status, html, ms } = await fetchHtml(ctx, `google:p${page}`, {
        url: 'https://www.google.com/search',
        searchParams: { q: query, num: '30', hl: 'en', start: String(page * 10) },
    });
    return result('google', query, kind, status, html, ms);
}

export async function searchStartpage(
    ctx: EngineFetchContext,
    query: string,
    kind: LinkedInKind,
): Promise<EngineResult> {
    const { status, html, ms } = await fetchHtml(ctx, 'startpage', {
        url: 'https://www.startpage.com/sp/search',
        method: 'POST',
        form: { query, language: 'english' },
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Referer: 'https://www.startpage.com/' },
    });
    return result('startpage', query, kind, status, html, ms);
}

export type NativeEngine = 'bing' | 'duckduckgo' | 'duckduckgo-lite' | 'google' | 'brave' | 'startpage';

/** @deprecated Use resolveEngines() from routes.ts — kept for diagnostics only. */
export const NATIVE_ENGINE_ORDER: NativeEngine[] = ['brave', 'bing', 'duckduckgo', 'duckduckgo-lite'];

export async function runNativeEngine(
    engine: NativeEngine,
    ctx: EngineFetchContext,
    query: string,
    kind: LinkedInKind,
    page = 0,
): Promise<EngineResult> {
    switch (engine) {
        case 'brave':
            return searchBrave(ctx, query, kind, page);
        case 'bing':
            return searchBing(ctx, query, kind, page);
        case 'duckduckgo':
            return searchDuckDuckGoHtml(ctx, query, kind);
        case 'duckduckgo-lite':
            return searchDuckDuckGoLite(ctx, query, kind);
        case 'google':
            return searchGoogle(ctx, query, kind, page);
        case 'startpage':
            return searchStartpage(ctx, query, kind);
    }
}

/** Run multiple engines in parallel; merge unique URLs (fastest-wins pattern). */
export async function runEnginesParallel(
    engines: NativeEngine[],
    ctx: EngineFetchContext,
    query: string,
    kind: LinkedInKind,
): Promise<EngineResult[]> {
    const settled = await Promise.allSettled(
        engines.map((engine) => runNativeEngine(engine, ctx, query, kind)),
    );
    return settled
        .filter((r): r is PromiseFulfilledResult<EngineResult> => r.status === 'fulfilled')
        .map((r) => r.value);
}
