/**
 * Foursquare place collection core.
 *
 * Reads Foursquare's own published place records through the official developer
 * interface using an access key: the caller's own key when supplied, otherwise
 * the Actor owner's shared key from the environment. The key is held in memory
 * only — never logged, never exported, never written to the dataset or webhooks.
 *
 * Never logs raw errors: callers present sanitized, user-facing messages only.
 */

import { Agent, ProxyAgent, fetch as undiciFetch, type Dispatcher } from 'undici';
import type { PlaceReview, SearchSort } from '../types.js';
import { mapTips, type RawPlace } from './mapping.js';

const BASE = 'https://api.foursquare.com/v3';

/** Attempts per logical request — connection drops are common at carrier edges. */
const MAX_ATTEMPTS = 3;

const USER_AGENTS = [
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_4) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15',
];

/** Structured collection error — callers map it to one fixed sentence. */
export class FoursquareClientError extends Error {
    readonly statusCode?: number;
    readonly accessKeyMissing: boolean;
    readonly accessKeyRejected: boolean;

    constructor(
        message: string,
        opts: { statusCode?: number; accessKeyMissing?: boolean; accessKeyRejected?: boolean } = {},
    ) {
        super(message);
        this.name = 'FoursquareClientError';
        this.statusCode = opts.statusCode;
        this.accessKeyMissing = opts.accessKeyMissing === true;
        this.accessKeyRejected = opts.accessKeyRejected === true;
    }
}

/** Field tiers — walked in order so an access level that lacks premium data still returns the rest. */
const CORE_FIELDS = ['fsq_id', 'name', 'location', 'categories', 'geocodes', 'link', 'timezone'];
const PRO_EXTRA_FIELDS = ['tel', 'website', 'email', 'social_media', 'description'];
const PREMIUM_FIELDS = ['hours', 'rating', 'stats', 'price', 'photos'];

export interface SearchOptions {
    query: string;
    /** Free-text location, e.g. "Austin, TX, US". */
    location?: string;
    latitude?: number | null;
    longitude?: number | null;
    radiusMeters?: number | null;
    limit: number;
    sort?: SearchSort;
    openNow?: boolean;
    includePremium?: boolean;
}

export interface FoursquareClientOptions {
    /** Access key resolved by the caller (user input first, then owner env). */
    apiKey?: string | null;
    /** Proxy for contact-detail website visits only. */
    getProxyUrl?: () => Promise<string | undefined>;
}

/**
 * Resolve the access key: an explicitly supplied key (the caller's own) wins,
 * otherwise the Actor owner's shared key from the environment.
 */
export function resolveAccessKey(inputKey?: string | null): string | null {
    const fromInput = (inputKey ?? '').trim();
    if (fromInput) return fromInput;

    const fromEnv = process.env.FOURSQUARE_API_KEY?.trim() || process.env.FSQ_API_KEY?.trim();
    return fromEnv || null;
}

/**
 * The collection surface used by the runner and features. Kept as an interface so
 * the same orchestration can be exercised end-to-end in local checks.
 */
export interface FoursquareDataSource {
    hasAccessKey(): boolean;
    premiumFieldsStatus(): boolean | null;
    warmUp(): Promise<void>;
    searchPlaces(opts: SearchOptions): Promise<RawPlace[]>;
    fetchPlaceDetails(fsqId: string, opts?: { includePremium?: boolean }): Promise<RawPlace | null>;
    fetchTips(fsqId: string, limit: number): Promise<PlaceReview[]>;
    fetchWebsiteHtml(url: string): Promise<string | null>;
}

export class FoursquareClient implements FoursquareDataSource {
    private readonly apiKey: string | null;
    private readonly getProxyUrl?: () => Promise<string | undefined>;
    private agentIndex = 0;
    private premiumUnavailable = false;
    private premiumChecked = false;

    constructor(opts: FoursquareClientOptions = {}) {
        this.apiKey = (opts.apiKey ?? '').trim() || null;
        this.getProxyUrl = opts.getProxyUrl;
    }

    hasAccessKey(): boolean {
        return Boolean(this.apiKey);
    }

    /** True when the last profile request confirmed premium fields are missing. */
    premiumFieldsStatus(): boolean | null {
        if (!this.premiumChecked) return null;
        return !this.premiumUnavailable;
    }

    private requireKey(): string {
        if (!this.apiKey) {
            throw new FoursquareClientError('missing access key', { accessKeyMissing: true });
        }
        return this.apiKey;
    }

    private headers(): Record<string, string> {
        const ua = USER_AGENTS[this.agentIndex % USER_AGENTS.length];
        this.agentIndex += 1;
        return {
            Authorization: this.requireKey(),
            Accept: 'application/json',
            'Accept-Language': 'en-US,en;q=0.9',
            'User-Agent': ua,
        };
    }

    private isFieldLevelError(status: number, body: string): boolean {
        if (status !== 400 && status !== 402 && status !== 403) return false;
        return /field|plan|premium|tier|subscription|upgrade|not\s+allowed/i.test(body);
    }

    /**
     * One request with a field-tier ladder and short retries.
     *
     * Carrier edges routinely drop idle keep-alive sockets, so a connection-level
     * failure is retried on a brand-new socket before it is treated as a real
     * failure. Field-tier failures fall through to the next tier; the failure
     * reason is never forwarded to the user.
     */
    private async requestJson<T>(
        path: string,
        params: Record<string, string | number | boolean | undefined>,
        fieldTiers: string[][],
        attempt = 0,
        freshSocket = false,
    ): Promise<T> {
        const tier = fieldTiers[0] ?? [];
        const url = new URL(`${BASE}${path}`);
        for (const [key, value] of Object.entries(params)) {
            if (value === undefined || value === null || value === '') continue;
            url.searchParams.set(key, String(value));
        }
        if (tier.length) url.searchParams.set('fields', tier.join(','));

        const dispatcher = freshSocket ? new Agent({ pipelining: 0, keepAliveTimeout: 1_000 }) : undefined;
        let status = 0;
        let text = '';
        try {
            const response = await undiciFetch(url, {
                dispatcher,
                headers: this.headers(),
                signal: AbortSignal.timeout(20_000),
            });
            status = response.status;
            // Read the body inside the retry ladder: a socket that dies mid-body
            // would otherwise surface as an unclassified failure.
            text = await response.text();
        } catch (error) {
            if (attempt < MAX_ATTEMPTS) {
                await new Promise((resolve) => setTimeout(resolve, 350 * (attempt + 1)));
                return this.requestJson<T>(path, params, fieldTiers, attempt + 1, true);
            }
            throw error instanceof Error ? error : new Error('request failed');
        } finally {
            if (dispatcher) await dispatcher.close().catch(() => undefined);
        }

        if (status === 429 || status >= 500) {
            if (attempt < MAX_ATTEMPTS) {
                await new Promise((resolve) => setTimeout(resolve, 600 * (attempt + 1)));
                return this.requestJson<T>(path, params, fieldTiers, attempt + 1, true);
            }
            throw new FoursquareClientError('upstream unavailable', { statusCode: status });
        }

        if (status === 401 || status === 403) {
            // A field-level rejection means the access level is fine but the
            // requested premium fields are not included.
            if (this.isFieldLevelError(status, text) && fieldTiers.length > 1) {
                if (fieldTiers[0].some((field) => PREMIUM_FIELDS.includes(field))) {
                    this.premiumUnavailable = true;
                    this.premiumChecked = true;
                }
                return this.requestJson<T>(path, params, fieldTiers.slice(1), 0);
            }
            throw new FoursquareClientError('access key rejected', {
                statusCode: status,
                accessKeyRejected: true,
            });
        }

        if (status === 400 || status === 402) {
            if (this.isFieldLevelError(status, text) && fieldTiers.length > 1) {
                if (fieldTiers[0].some((field) => PREMIUM_FIELDS.includes(field))) {
                    this.premiumUnavailable = true;
                    this.premiumChecked = true;
                }
                return this.requestJson<T>(path, params, fieldTiers.slice(1), 0);
            }
            throw new FoursquareClientError('request rejected', { statusCode: status });
        }

        if (status === 404) {
            throw new FoursquareClientError('not found', { statusCode: 404 });
        }

        if (status < 200 || status >= 300) {
            throw new FoursquareClientError('unexpected status', { statusCode: status });
        }

        try {
            return JSON.parse(text) as T;
        } catch {
            throw new FoursquareClientError('unreadable response', { statusCode: status });
        }
    }

    private fieldTiers(includePremium: boolean): string[][] {
        if (includePremium && !this.premiumUnavailable) {
            return [
                [...CORE_FIELDS, ...PRO_EXTRA_FIELDS, ...PREMIUM_FIELDS],
                [...CORE_FIELDS, ...PRO_EXTRA_FIELDS],
                [...CORE_FIELDS],
            ];
        }
        return [[...CORE_FIELDS, ...PRO_EXTRA_FIELDS], [...CORE_FIELDS]];
    }

    /**
     * Confirm the access key works before any collection starts, so a missing
     * or rejected key is reported clearly instead of producing an empty run.
     */
    async warmUp(): Promise<void> {
        if (!this.apiKey) {
            throw new FoursquareClientError('missing access key', { accessKeyMissing: true });
        }
        await this.requestJson<{ results?: RawPlace[] }>(
            '/places/search',
            { query: 'cafe', limit: 1 },
            [['fsq_id']],
        );
    }

    /** Keyword/location search. Returns clean place cards. */
    async searchPlaces(opts: SearchOptions): Promise<RawPlace[]> {
        const params: Record<string, string | number | boolean | undefined> = {
            query: opts.query,
            limit: Math.max(1, Math.min(opts.limit, 50)),
            sort: (opts.sort ?? 'relevance').toUpperCase(),
        };

        if (typeof opts.latitude === 'number' && typeof opts.longitude === 'number') {
            params.ll = `${opts.latitude},${opts.longitude}`;
            if (opts.radiusMeters) params.radius = Math.min(Math.max(opts.radiusMeters, 50), 100_000);
        } else if (opts.location) {
            params.near = opts.location;
        }

        if (opts.openNow) params.open_now = true;

        const data = await this.requestJson<{ results?: RawPlace[] }>(
            '/places/search',
            params,
            this.fieldTiers(opts.includePremium === true),
        );
        return Array.isArray(data.results) ? data.results : [];
    }

    /** Full published profile for one place. */
    async fetchPlaceDetails(fsqId: string, opts: { includePremium?: boolean } = {}): Promise<RawPlace | null> {
        const data = await this.requestJson<RawPlace>(
            `/places/${encodeURIComponent(fsqId)}`,
            {},
            this.fieldTiers(opts.includePremium === true),
        );
        return data && typeof data === 'object' ? data : null;
    }

    /**
     * Public reviews and tips for one place. Premium data on most access levels —
     * a record with no reviews is still a complete, valid row.
     */
    async fetchTips(fsqId: string, limit: number): Promise<PlaceReview[]> {
        const data = await this.requestJson<{ tips?: RawPlace['tips'] }>(
            `/places/${encodeURIComponent(fsqId)}/tips`,
            { limit: Math.max(1, Math.min(limit, 50)), sort: 'POPULAR' },
            [['text', 'created_at', 'likes', 'loggers'], ['text', 'created_at']],
        );
        const tips = Array.isArray(data?.tips) ? data.tips : [];
        return mapTips(tips ?? []);
    }

    /** Fetch a business's own website for published contact details. */
    async fetchWebsiteHtml(websiteUrl: string): Promise<string | null> {
        let dispatcher: Dispatcher | undefined;
        try {
            const proxyUrl = await this.getProxyUrl?.();
            if (proxyUrl) dispatcher = new ProxyAgent(proxyUrl);
        } catch {
            dispatcher = undefined;
        }

        try {
            const response = await undiciFetch(websiteUrl, {
                dispatcher,
                headers: {
                    'User-Agent': USER_AGENTS[this.agentIndex % USER_AGENTS.length],
                    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                    'Accept-Language': 'en-US,en;q=0.9',
                },
                signal: AbortSignal.timeout(12_000),
            });
            if (!response.ok) {
                await response.arrayBuffer().catch(() => undefined);
                return null;
            }
            return await response.text();
        } catch {
            return null;
        }
    }
}
