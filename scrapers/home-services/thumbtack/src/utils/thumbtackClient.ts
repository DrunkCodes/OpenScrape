/**
 * Catalog client.
 *
 * One warmed session per pool slot, each with its own sticky connection, so a
 * run reuses healthy sessions instead of opening a cold one per item. A slot
 * that is challenged is replaced with a brand new session before retrying, and
 * every failure leaves this class as a fixed, user-safe sentence.
 *
 * Secrets rule: the raw error object is never logged and never forwarded.
 */
import { ProxyAgent, fetch as undiciFetch, type Dispatcher } from 'undici';
import type { RunLogger } from '../types.js';
import { safeFailureMessage } from './safeLog.js';
import { SITE_ORIGIN, asArray, asObject } from './mapping.js';

export type ProxyUrlFactory = (sessionId: string) => Promise<string | undefined>;

const BROWSERS = [
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:125.0) Gecko/20100101 Firefox/125.0',
];

const DOCUMENT_HEADERS: Record<string, string> = {
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
    'Accept-Encoding': 'gzip, deflate, br, zstd',
    'Upgrade-Insecure-Requests': '1',
    'sec-ch-ua': '"Chromium";v="124", "Google Chrome";v="124", "Not-A.Brand";v="99"',
    'sec-ch-ua-mobile': '?0',
    'sec-ch-ua-platform': '"Windows"',
    'sec-fetch-dest': 'document',
    'sec-fetch-mode': 'navigate',
    'sec-fetch-site': 'none',
    'sec-fetch-user': '?1',
};

interface Session {
    id: string;
    index: number;
    cookies: Map<string, string>;
    proxyUrl?: string;
    dispatcher?: Dispatcher;
}

export interface ProCard {
    pro: Record<string, unknown>;
    structured?: Record<string, unknown>;
}

export interface CategoryPage {
    categorySlug: string;
    cards: ProCard[];
    /** Neighbouring categories that can widen a search when a cap is not met. */
    related: Array<{ label: string; slug: string }>;
}

export interface CityIndex {
    /** label → category slug, straight from the city's own navigation. */
    byLabel: Map<string, string>;
    slugs: string[];
}

export class ThumbtackClient {
    private readonly newProxyUrl: ProxyUrlFactory;
    private readonly poolSize: number;
    private readonly maxRetries: number;
    private readonly timeoutMs: number;
    private readonly log?: RunLogger;
    private readonly sessions: Session[] = [];
    private nextSlot = 0;
    private warmedUp = false;

    constructor(options: {
        newProxyUrl: ProxyUrlFactory;
        poolSize?: number;
        maxRetries?: number;
        timeoutMs?: number;
        log?: RunLogger;
    }) {
        this.newProxyUrl = options.newProxyUrl;
        this.poolSize = Math.max(1, options.poolSize ?? 6);
        this.maxRetries = Math.max(1, options.maxRetries ?? 5);
        this.timeoutMs = options.timeoutMs ?? 30_000;
        this.log = options.log;
    }

    private userAgent(): string {
        return BROWSERS[Math.floor(Math.random() * BROWSERS.length)];
    }

    /** A fresh, unguessable session identifier (never reused across slots). */
    private newSessionId(index: number): string {
        return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 9)}${index}`;
    }

    private slot(): Session {
        while (this.sessions.length < this.poolSize) {
            const index = this.sessions.length;
            this.sessions.push({ id: this.newSessionId(index), index, cookies: new Map() });
        }
        const session = this.sessions[this.nextSlot % this.sessions.length];
        this.nextSlot += 1;
        return session;
    }

    /**
     * Every slot keeps one connection for its whole lifetime.
     * A replacement always gets a brand-new session so two slots can never
     * share one exit at the same time.
     */
    private async ensureProxy(session: Session, force = false): Promise<void> {
        if (session.proxyUrl && !force) return;
        if (force) session.id = this.newSessionId(session.index);
        try {
            const proxyUrl = await this.newProxyUrl(session.id);
            session.proxyUrl = proxyUrl;
            session.dispatcher = proxyUrl ? new ProxyAgent(proxyUrl) : undefined;
        } catch {
            session.proxyUrl = undefined;
            session.dispatcher = undefined;
        }
    }

    private cookieHeader(session: Session): string {
        return [...session.cookies].map(([name, value]) => `${name}=${value}`).join('; ');
    }

    private rememberCookies(session: Session, values: string[]): void {
        for (const raw of values) {
            const first = raw.split(';')[0]?.trim() ?? '';
            const eq = first.indexOf('=');
            if (eq > 0) session.cookies.set(first.slice(0, eq), first.slice(eq + 1));
        }
    }

    /**
     * Prepare every slot in one parallel pass: each one gets its own connection
     * up front, and the connections themselves come up on first use — inside the
     * real work, in parallel, instead of as extra round trips.
     */
    async warmUp(): Promise<void> {
        if (this.warmedUp) return;
        const sessions = Array.from({ length: this.poolSize }, () => this.slot());
        await Promise.all(sessions.map((session) => this.ensureProxy(session)));
        this.warmedUp = true;
    }

    /** A challenged slot is never reused — it gets a brand new session. */
    private async recycle(session: Session): Promise<void> {
        this.log?.warning('Connection check encountered — rotating to a fresh session and retrying…');
        session.cookies.clear();
        await this.ensureProxy(session, true);
    }

    private buildUrl(target: string): string {
        const value = target.trim();
        if (/^https?:\/\//i.test(value)) return value;
        return `${SITE_ORIGIN}${value.startsWith('/') ? value : `/${value}`}`;
    }

    /**
     * Retrieve one document. Returns null for a page that simply does not exist
     * (a wrong category or city) so callers can try a different spelling.
     */
    async fetchDocument(target: string, referer?: string): Promise<string | null> {
        const url = this.buildUrl(target);
        await this.ensureProxy(this.slot());

        let lastMessage = 'Temporary network issue while fetching details.';

        for (let attempt = 1; attempt <= this.maxRetries; attempt += 1) {
            const slot = this.slot();
            await this.ensureProxy(slot);
            const cookie = this.cookieHeader(slot);

            try {
                const response = await undiciFetch(url, {
                    headers: {
                        ...DOCUMENT_HEADERS,
                        'User-Agent': this.userAgent(),
                        ...(cookie ? { Cookie: cookie } : {}),
                        ...(referer ? { Referer: referer } : {}),
                    },
                    ...(slot.dispatcher ? { dispatcher: slot.dispatcher } : {}),
                    redirect: 'follow',
                    signal: AbortSignal.timeout(this.timeoutMs),
                });

                this.rememberCookies(slot, response.headers.getSetCookie?.() ?? []);
                const status = response.status;

                if (status === 404 || status === 410) {
                    await response.text();
                    return null;
                }

                // A soft challenge or a gateway hiccup: this slot is spent.
                if (status === 202 || status === 403 || status === 429 || status >= 500) {
                    lastMessage =
                        status === 429 || status >= 500
                            ? 'A data source is busy right now. Lower the workload or try again shortly.'
                            : 'A data source refused this attempt. Retries usually help.';
                    await response.text();
                    await this.recycle(slot);
                    await new Promise((resolve) => setTimeout(resolve, 350 * attempt + Math.random() * 250));
                    continue;
                }

                const body = await response.text();
                if (!body || body.length < 400) {
                    lastMessage = 'A data source returned an unusable response. Retrying usually helps.';
                    await this.recycle(slot);
                    await new Promise((resolve) => setTimeout(resolve, 300 * attempt + Math.random() * 200));
                    continue;
                }

                return body;
            } catch (error) {
                lastMessage = safeFailureMessage(error);
                await this.recycle(slot);
                if (attempt >= this.maxRetries) break;
                await new Promise((resolve) => setTimeout(resolve, 350 * attempt + Math.random() * 250));
            }
        }

        throw new Error(lastMessage);
    }

    /**
     * Pull a structured object out of a document, string-aware, so braces or
     * quotes inside strings can never truncate the result.
     */
    extractObject(body: string, marker: string): Record<string, unknown> | null {
        const markerIndex = body.indexOf(marker);
        if (markerIndex < 0) return null;
        const start = body.indexOf('{', markerIndex + marker.length - 1);
        if (start < 0) return null;

        let depth = 0;
        let end = -1;
        let inString = false;
        let escaped = false;

        for (let i = start; i < body.length; i += 1) {
            const char = body[i];
            if (inString) {
                if (escaped) escaped = false;
                else if (char === '\\') escaped = true;
                else if (char === '"') inString = false;
                continue;
            }
            if (char === '"') inString = true;
            else if (char === '{') depth += 1;
            else if (char === '}') {
                depth -= 1;
                if (depth === 0) {
                    end = i + 1;
                    break;
                }
            }
        }

        if (end < 0) return null;
        try {
            return JSON.parse(body.slice(start, end)) as Record<string, unknown>;
        } catch {
            return null;
        }
    }

    /** Decode the published profile document attached to a pro page. */
    extractStructuredData(body: string): Record<string, unknown>[] {
        const out: Record<string, unknown>[] = [];
        const pattern = /<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g;
        for (const match of body.matchAll(pattern)) {
            try {
                const parsed = JSON.parse(match[1]) as Record<string, unknown>;
                const graph = asArray(parsed['@graph']);
                if (graph.length) {
                    for (const node of graph) {
                        const entry = asObject(node);
                        if (entry) out.push(entry);
                    }
                } else {
                    out.push(parsed);
                }
            } catch {
                /* skip malformed blocks */
            }
        }
        return out;
    }

    /** Category navigation for one city — label plus the slug it maps to. */
    async getCityIndex(stateSlug: string, citySlug: string): Promise<CityIndex | null> {
        const body = await this.fetchDocument(`/${stateSlug}/${citySlug}`);
        if (!body) return null;

        const state = this.extractObject(body, '__NEXT_DATA__');
        const pageProps = asObject(asObject(state?.props)?.pageProps);
        const cityPage = asObject(pageProps?.cityStatePage);
        const children = asArray(cityPage?.children);

        const byLabel = new Map<string, string>();
        const slugs: string[] = [];
        for (const raw of children) {
            const child = asObject(raw);
            const label = typeof child?.label === 'string' ? child.label.trim() : '';
            const href = typeof child?.href === 'string' ? child.href : '';
            const slug = href.split('/').filter(Boolean).pop();
            if (!label || !slug) continue;
            byLabel.set(label.toLowerCase(), slug);
            byLabel.set(label.toLowerCase().replace(/[^a-z0-9]+/g, '-'), slug);
            slugs.push(slug);
        }

        return { byLabel, slugs };
    }

    /** The pro list for one city + category. */
    async getCategoryPage(stateSlug: string, citySlug: string, categorySlug: string): Promise<CategoryPage | null> {
        const body = await this.fetchDocument(`/${stateSlug}/${citySlug}/${categorySlug}`);
        if (!body) return null;

        const state = this.extractObject(body, '__NEXT_DATA__');
        const pageProps = asObject(asObject(state?.props)?.pageProps);
        const frontDoor = asObject(pageProps?.frontDoorPage);
        const section = asObject(frontDoor?.proListSection);
        if (!section) return null;

        const pros = asArray(section.proListResults).map((entry) => asObject(entry) ?? {});
        const structured = asArray(section.structuredData).map((entry) => asObject(entry) ?? {});

        const cards: ProCard[] = pros.map((pro, index) => {
            const url = String(pro.url ?? '');
            const matched =
                structured.find((entry) => String(entry.url ?? '').split('?')[0] === url.split('?')[0]) ??
                structured[index];
            return { pro, structured: matched };
        });

        const related: Array<{ label: string; slug: string }> = [];
        const navigation = asObject(frontDoor?.onPageNavigation);
        for (const raw of asArray(navigation?.items)) {
            const item = asObject(raw);
            const label = typeof item?.title === 'string' ? item.title.trim() : '';
            const href = typeof item?.url === 'string' ? item.url : '';
            const slug = href.split('/').filter(Boolean).pop();
            if (label && slug && slug !== categorySlug) related.push({ label, slug });
        }

        return { categorySlug, cards, related };
    }

    /** Public profile document for one pro. */
    async getProfile(target: string): Promise<{ graph: Record<string, unknown>[]; body: string } | null> {
        const body = await this.fetchDocument(target);
        if (!body) return null;
        return { graph: this.extractStructuredData(body), body };
    }
}
