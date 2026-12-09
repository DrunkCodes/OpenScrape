/**
 * Outbound client used by contact enrichment.
 *
 * Two responsibilities, both deliberately isolated from the venue client:
 *  1. Resolve a business to its canonical place entry (website, phone, address).
 *  2. Fetch a business's own website so it can be read for contact details.
 *
 * Every request is independent — no cookie or session state is shared — so
 * several may run at once. Nothing here ever re-throws or logs a raw transport
 * error: failures become a fixed, user-safe kind with no host, URL or parameter
 * data attached.
 */

import { HttpsProxyAgent } from 'hpagent';
import { gotScraping } from 'got-scraping';
import { getNth, stripPayloadPrefix, toStringArray } from '../utils/array.js';
import { sleep } from '../utils/concurrency.js';

const PLACE_SEARCH_ENDPOINT = 'https://maps.google.com/search';
/** Tuned so a lookup resolves the venue itself rather than the wider area. */
const LOOKUP_ZOOM = 15.6;
/** Tight budgets: a slow lookup is retried once on a fresh exit, not waited out. */
const LOOKUP_TIMEOUT_MS = 12_000;
const PAGE_TIMEOUT_MS = 10_000;
const MAX_BODY_CHARS = 500_000;

export type ContactFailureKind = 'busy' | 'unavailable' | 'network' | 'timeout' | 'unexpected';

/** Normalised, user-safe failure. Carries no host, URL or parameter data. */
export class ContactClientError extends Error {
    readonly kind: ContactFailureKind;

    constructor(kind: ContactFailureKind) {
        super(kind);
        this.name = 'ContactClientError';
        this.kind = kind;
    }
}

export interface PlaceCandidate {
    title: string | null;
    website: string | null;
    phone: string | null;
    address: string | null;
    neighborhood: string | null;
    latitude: number | null;
    longitude: number | null;
    placeId: string | null;
    dataId: string | null;
    category: string | null;
}

export interface ContactClientOptions {
    /** Fresh proxy URL per request — these calls need no sticky session. */
    getProxyUrl?: () => Promise<string | null | undefined>;
    maxAttempts?: number;
}

function classify(raw: string): ContactFailureKind {
    const text = raw.toLowerCase();
    if (/timeout|timed out|etimedout|deadline|aborted/.test(text)) return 'timeout';
    if (/enotfound|eai_again|econnrefused|econnreset|socket|network|tls|dns|proxy|tunnel/.test(text)) {
        return 'network';
    }
    return 'unexpected';
}

function asText(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    return trimmed ? trimmed : null;
}

function asNumber(value: unknown): number | null {
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** Coordinates keep the lookup anchored to the venue's own position. */
function buildLookupQuery(latitude: number, longitude: number): string {
    return (
        `!4m12!1m3!1d3826.902183192154!2d${longitude}!3d${latitude}!2m3!1f0!2f0!3f0!3m2!1i600!2i800!4f${LOOKUP_ZOOM}!7i20!8i0` +
        '!10b1!12m22!1m3!18b1!30b1!34e1!2m3!5m1!6e2!20e3!4b0!10b1!12b1!13b1!16b1!17m1!3e1!20m3!5e2!6b1!14b1!46m1!1b0!96b1!19m4!2m3!1i360!2i120!4i8'
    );
}

function buildLookupUrl(query: string, latitude: number, longitude: number, language: string, country: string): string {
    const params = new URLSearchParams({
        tbm: 'map',
        authuser: '0',
        hl: language,
        gl: country,
        q: query,
        pb: buildLookupQuery(latitude, longitude),
    });
    return `${PLACE_SEARCH_ENDPOINT}?${params.toString()}`;
}

/**
 * A business entry is identified by shape rather than by position, so both the
 * single-result and multi-result payload layouts are handled. Entries that do
 * not match the expected shape are skipped rather than guessed at.
 */
function isBusinessEntry(value: unknown): boolean {
    return (
        Array.isArray(value) &&
        typeof value[11] === 'string' &&
        (value[11] as string).trim() !== '' &&
        Array.isArray(value[9]) &&
        typeof value[9][2] === 'number'
    );
}

function businessToCandidate(business: unknown[]): PlaceCandidate {
    const title = asText(getNth<string>(business, 11));
    const latitude = asNumber(getNth<number>(business, 9, 2));
    const longitude = asNumber(getNth<number>(business, 9, 3));
    const placeId = asText(getNth<string>(business, 78));
    const dataId = asText(getNth<string>(business, 10));
    const address =
        asText(getNth<string>(business, 18)) ??
        asText(getNth<string>(business, 39)) ??
        (Array.isArray(getNth(business, 2)) ? toStringArray(getNth(business, 2)).join(', ') || null : null);

    return {
        title,
        website: asText(getNth<string>(business, 7, 0)),
        // Two placements carry the number depending on the entry layout.
        phone: asText(getNth<string>(business, 178, 0, 0)) ?? asText(getNth<string>(business, 3, 0)),
        address,
        neighborhood: asText(getNth<string>(business, 14)),
        latitude,
        longitude,
        placeId,
        dataId,
        category: toStringArray(getNth(business, 13))[0] ?? null,
    };
}

/** Read every business entry out of a lookup payload. Never throws. */
export function parseCandidatePayload(body: string): PlaceCandidate[] {
    let data: unknown;
    try {
        data = JSON.parse(stripPayloadPrefix(body));
    } catch {
        return [];
    }

    const rows = getNth<unknown[]>(data, 0, 1);
    if (!Array.isArray(rows)) return [];

    const candidates: PlaceCandidate[] = [];
    for (const row of rows) {
        const business = getNth<unknown[]>(row, 14);
        if (!isBusinessEntry(business)) continue;
        candidates.push(businessToCandidate(business as unknown[]));
    }
    return candidates;
}

export class ContactClient {
    private readonly options: ContactClientOptions;

    /**
     * Keep-alive tunnel per exit — a website's pages (landing + contact) are
     * read back to back, so reusing the connection saves a full tunnel setup
     * plus TLS handshake on every page after the first.
     */
    private readonly siteAgents = new Map<string, HttpsProxyAgent>();

    constructor(options: ContactClientOptions = {}) {
        this.options = options;
    }

    private async proxy(): Promise<string | null> {
        try {
            return (await this.options.getProxyUrl?.()) ?? null;
        } catch {
            return null;
        }
    }

    /** Reuse one keep-alive tunnel per exit; a null exit means no proxying. */
    private async siteAgent(): Promise<{ https: HttpsProxyAgent } | undefined> {
        const proxyUrl = await this.proxy();
        if (!proxyUrl) return undefined;
        let agent = this.siteAgents.get(proxyUrl);
        if (!agent) {
            agent = new HttpsProxyAgent({ proxy: proxyUrl, keepAlive: true });
            this.siteAgents.set(proxyUrl, agent);
        }
        return { https: agent };
    }

    private get maxAttempts(): number {
        return Math.max(1, this.options.maxAttempts ?? 2);
    }

    /** Resolve a business name at a position to its canonical place entries. */
    async lookupPlace(input: {
        query: string;
        latitude: number;
        longitude: number;
        language?: string;
        country?: string;
    }): Promise<PlaceCandidate[]> {
        const url = buildLookupUrl(
            input.query,
            input.latitude,
            input.longitude,
            input.language ?? 'en',
            input.country ?? 'us',
        );

        let lastKind: ContactFailureKind = 'unexpected';

        for (let attempt = 1; attempt <= this.maxAttempts; attempt += 1) {
            let response: { statusCode?: number; body?: unknown };
            try {
                response = await gotScraping({
                    url,
                    method: 'GET',
                    headers: {
                        Accept: '*/*',
                        'Accept-Language': 'en-US,en;q=0.9',
                        Referer: 'https://www.google.com/maps/',
                    },
                    proxyUrl: await this.proxy(),
                    responseType: 'text',
                    timeout: { request: LOOKUP_TIMEOUT_MS },
                    throwHttpErrors: false,
                    followRedirect: true,
                    retry: { limit: 0 },
                });
            } catch (error) {
                lastKind = classify(error instanceof Error ? error.message : String(error));
                if (attempt >= this.maxAttempts) break;
                await sleep(600 * attempt + Math.floor(Math.random() * 400));
                continue;
            }

            const status = response.statusCode ?? 0;
            if (status === 429 || status === 503) {
                lastKind = 'busy';
                if (attempt >= this.maxAttempts) break;
                await sleep(900 * attempt + Math.floor(Math.random() * 500));
                continue;
            }
            if (status >= 400) {
                lastKind = status >= 500 ? 'unavailable' : 'unexpected';
                if (attempt >= this.maxAttempts) break;
                await sleep(600 * attempt);
                continue;
            }

            const candidates = parseCandidatePayload(String(response.body ?? ''));
            if (candidates.length) return candidates;

            // A valid response with no entries is often a transient miss — one
            // more attempt on a different exit usually resolves it.
            lastKind = 'unexpected';
            if (attempt >= this.maxAttempts) break;
            await sleep(700 * attempt);
        }

        throw new ContactClientError(lastKind);
    }

    /** Fetch a business's own website. Best-effort: returns null instead of throwing. */
    async fetchPage(url: string): Promise<string | null> {
        let parsed: URL;
        try {
            parsed = new URL(url);
        } catch {
            return null;
        }
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;

        try {
            const response = await gotScraping({
                url: parsed.toString(),
                method: 'GET',
                headers: { Accept: 'text/html,application/xhtml+xml', 'Accept-Language': 'en-US,en;q=0.9' },
                // HTTP/1.1 over a reused tunnel — sites and their contact pages
                // are plain HTML, and reusing the connection is much faster.
                http2: false,
                agent: await this.siteAgent(),
                responseType: 'text',
                timeout: { request: PAGE_TIMEOUT_MS },
                throwHttpErrors: false,
                followRedirect: true,
                retry: { limit: 0 },
            });

            if ((response.statusCode ?? 0) >= 400) return null;
            const body = String(response.body ?? '');
            return body.length > MAX_BODY_CHARS ? body.slice(0, MAX_BODY_CHARS) : body;
        } catch {
            return null;
        }
    }
}
