/**
 * Network layer for marketplace collection.
 *
 * SECRECY RULE (house rule): no URL, host, parameter, or proxy host may ever
 * reach the logs, output, or errors. This file is the SINGLE choke point that
 * converts every low-level failure into a fixed, user-safe sentence via
 * `safeFetchMessage()`. Callers must never log or forward raw error objects.
 */

import { fetch, ProxyAgent } from 'undici';
import { load } from 'cheerio';
import type { ProxyConfig, AmazonCountryCode } from '../types.js';
import { marketplaceHeaders, isMarketplaceErrorPage, isBotChallenge } from './html.js';
import { buildProxyUrl, newSessionId } from './proxy.js';
import { sleep } from './parsing.js';

/** Fixed user-facing failure categories — never carry URLs or hosts. */
export type FetchFailureKind = 'not_found' | 'blocked' | 'timeout' | 'network' | 'server';

const FAILURE_MESSAGE: Record<FetchFailureKind, string> = {
    not_found: 'The requested item does not exist.',
    blocked: 'The marketplace temporarily refused this run — rotating sessions and retrying.',
    timeout: 'The marketplace took too long to respond — retrying.',
    network: 'A temporary network problem occurred — retrying.',
    server: 'The marketplace had a temporary problem — retrying.',
};

/**
 * The ONE place low-level errors become user-safe sentences.
 * Every catch block in the actor routes through this function.
 */
export function safeFetchMessage(error: unknown): string {
    if (error instanceof PageNotFoundError) return FAILURE_MESSAGE.not_found;
    if (error instanceof BlockedError) return FAILURE_MESSAGE.blocked;
    if (error instanceof TimeoutError) return FAILURE_MESSAGE.timeout;
    if (error instanceof NetworkError) return FAILURE_MESSAGE.network;
    if (error instanceof ServerError) return FAILURE_MESSAGE.server;
    const code = (error as { code?: string } | null)?.code;
    if (code === 'UND_ERR_CONNECT_TIMEOUT' || code === 'UND_ERR_HEADERS_TIMEOUT' || code === 'UND_ERR_BODY_TIMEOUT') {
        return FAILURE_MESSAGE.timeout;
    }
    if (code === 'ECONNRESET' || code === 'ECONNREFUSED' || code === 'ETIMEDOUT' || code === 'EPIPE' || code === 'UND_ERR_SOCKET') {
        return FAILURE_MESSAGE.network;
    }
    return FAILURE_MESSAGE.network;
}

export class PageNotFoundError extends Error {
    constructor() {
        super(FAILURE_MESSAGE.not_found);
        this.name = 'PageNotFoundError';
    }
}

export class BlockedError extends Error {
    public readonly statusCode: number;
    constructor(statusCode: number) {
        super(FAILURE_MESSAGE.blocked);
        this.name = 'BlockedError';
        this.statusCode = statusCode;
    }
}

export class TimeoutError extends Error {
    constructor() {
        super(FAILURE_MESSAGE.timeout);
        this.name = 'TimeoutError';
    }
}

export class NetworkError extends Error {
    constructor() {
        super(FAILURE_MESSAGE.network);
        this.name = 'NetworkError';
    }
}

export class ServerError extends Error {
    constructor() {
        super(FAILURE_MESSAGE.server);
        this.name = 'ServerError';
    }
}

export interface FetchOptions {
    country?: AmazonCountryCode;
    /** Sticky proxy session id; fresh sessions are used on retry after a block. */
    sessionId?: string;
    headers?: Record<string, string>;
    timeoutMs?: number;
    maxRetries?: number;
}

export interface HttpClientOptions {
    /** Custom proxy credentials (username-parameter syntax, e.g. local dev gateways). */
    proxy?: ProxyConfig | null;
    /** Ready-made proxy URL provider (the platform proxy service). Takes precedence over `proxy`. */
    getProxyUrl?: (sessionId?: string) => string | undefined | Promise<string | undefined>;
    /** ISO country appended to the proxy username for geo targeting (e.g. 'us'). */
    proxyCountry?: string;
    timeoutMs?: number;
    maxRetries?: number;
    log?: (message: string) => void;
}

const agentCache = new Map<string, ProxyAgent>();
const AGENT_CACHE_LIMIT = 1_000;

function getAgent(proxyUrl: string): ProxyAgent {
    let agent = agentCache.get(proxyUrl);
    if (!agent) {
        agent = new ProxyAgent({ uri: proxyUrl, requestTls: { rejectUnauthorized: false } });
        if (agentCache.size >= AGENT_CACHE_LIMIT) agentCache.clear();
        agentCache.set(proxyUrl, agent);
    }
    return agent;
}

function toTypedError(error: unknown): Error {
    if (error instanceof PageNotFoundError || error instanceof BlockedError) return error;
    const err = error as { code?: string; name?: string };
    if (err?.name === 'TimeoutError' || err?.name === 'AbortError') return new TimeoutError();
    if (typeof err?.code === 'string' && err.code.startsWith('UND_ERR')) return new TimeoutError();
    if (typeof err?.code === 'string' && err.code.startsWith('E')) return new NetworkError();
    return new NetworkError();
}

/**
 * Marketplace client. Every page is a plain document fetch with browser-like
 * headers through a geo-targeted rotating residential session.
 */
export class HttpClient {
    private proxy?: ProxyConfig | null;
    private getProxyUrl?: (sessionId?: string) => string | undefined | Promise<string | undefined>;
    private proxyCountry: string;
    private timeoutMs: number;
    private maxRetries: number;
    private log?: (message: string) => void;

    constructor(options: HttpClientOptions) {
        this.proxy = options.proxy ?? null;
        this.getProxyUrl = options.getProxyUrl;
        this.proxyCountry = options.proxyCountry ?? 'us';
        this.timeoutMs = options.timeoutMs ?? 30_000;
        this.maxRetries = options.maxRetries ?? 4;
        this.log = options.log;
    }

    private async proxyUrl(sessionId?: string): Promise<string | undefined> {
        // Platform proxy service hands out ready-to-use URLs (its own session
        // syntax) — never rewrite those credentials.
        if (this.getProxyUrl) {
            return await this.getProxyUrl(sessionId ?? newSessionId());
        }
        if (!this.proxy) return undefined;
        return buildProxyUrl(this.proxy, {
            country: this.proxyCountry,
            sessionId: sessionId ?? newSessionId(),
        });
    }

    /** Fetch a page and return the HTML body, retrying with fresh sessions on blocks. */
    async fetchHtml(url: string, options: FetchOptions = {}): Promise<string> {
        const country = options.country ?? 'US';
        const timeoutMs = options.timeoutMs ?? this.timeoutMs;
        const maxRetries = options.maxRetries ?? this.maxRetries;
        let lastError: Error | null = null;

        for (let attempt = 1; attempt <= maxRetries; attempt++) {
            // First attempt keeps the caller's sticky session; retries get a fresh IP.
            const sessionId = attempt === 1 ? options.sessionId : newSessionId(12);
            const proxyUrl = await this.proxyUrl(sessionId);
            const dispatcher = proxyUrl ? getAgent(proxyUrl) : undefined;

            try {
                const response = await fetch(url, {
                    method: 'GET',
                    headers: marketplaceHeaders(country, options.headers),
                    dispatcher,
                    signal: AbortSignal.timeout(timeoutMs),
                    redirect: 'follow',
                });
                // Force UTF-8 decoding: the marketplace sometimes omits the charset
                // header, which would otherwise produce mojibake addresses.
                const buffer = await response.arrayBuffer();
                const html = new TextDecoder('utf-8').decode(buffer);

                if (response.status === 404 || response.status === 410) {
                    throw new PageNotFoundError();
                }

                const isLightweightFragment = url.includes('aodAjaxMain');
                if (
                    response.status === 503 ||
                    response.status === 429 ||
                    isBotChallenge(html) ||
                    (!isLightweightFragment && isMarketplaceErrorPage(html))
                ) {
                    throw new BlockedError(response.status);
                }

                if (!response.ok) {
                    if (response.status >= 500 && attempt < maxRetries) {
                        throw new ServerError();
                    }
                    throw new PageNotFoundError();
                }

                if ((!html || html.length < 400) && attempt < maxRetries) {
                    await sleep(1_000 * attempt);
                    continue;
                }

                if (!html) throw new PageNotFoundError();
                return html;
            } catch (error) {
                if (error instanceof PageNotFoundError) throw error;
                lastError = toTypedError(error);
                const retryable =
                    lastError instanceof BlockedError ||
                    lastError instanceof TimeoutError ||
                    lastError instanceof NetworkError ||
                    lastError instanceof ServerError;
                if (!retryable || attempt >= maxRetries) {
                    throw lastError;
                }
                this.log?.(`Temporary marketplace issue — attempt ${attempt + 1}/${maxRetries}.`);
                await sleep(1_500 * attempt);
            }
        }

        throw lastError ?? new NetworkError();
    }

    /** Fetch HTML and return it with a ready cheerio instance. */
    async fetchCheerio(url: string, options: FetchOptions = {}) {
        const html = await this.fetchHtml(url, options);
        return { html, $: load(html) };
    }
}
