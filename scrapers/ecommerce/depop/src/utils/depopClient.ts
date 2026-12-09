import { gotScraping } from 'got-scraping';
import type { DepopCountryCode } from '../types.js';
import type { BrowserClearance } from './clearanceProvider.js';
import { extractCatalogPage, extractJsonLd, findEmbeddedObject, parseValueAfter, unescapeEmbedded } from './pageData.js';

const WEB_BASE = 'https://www.depop.com';
const RETRYABLE_STATUS = new Set([403, 429, 500, 502, 503, 504]);
/** Per-session pacing: each sticky exit IP keeps its own gap, so parallelism helps. */
const DEFAULT_GAP_MS = 700;
const MIN_GAP_MS = 400;
const MAX_GAP_MS = 5000;
const GAP_WIDEN_FACTOR = 1.6;
const GAP_RELAX_FACTOR = 0.85;
// Cloudflare scoring is transient: a refused page often serves normally a little later.
const RETRY_DELAYS_MS = [2000, 4000, 8000, 12_000, 15_000, 15_000, 15_000];

export class DepopApiError extends Error {
    constructor(
        message: string,
        public readonly statusCode?: number,
        public readonly retryable = false,
    ) {
        super(message);
        this.name = 'DepopApiError';
    }
}

export interface DepopClientOptions {
    /** Proxy URL pinned to a session id, or undefined for a direct connection. */
    getProxyUrl?: (sessionId?: string) => Promise<string | undefined>;
    country?: DepopCountryCode;
    maxRetries?: number;
    /** Sticky connection sessions — fewer IP changes means fewer blocks. */
    sessionCount?: number;
    /** Allow a direct connection after every proxied attempt failed. */
    allowDirectFallback?: boolean;
    /** Obtain a warmed-up browser session for this proxy session, if available. */
    getClearance?: (sessionId: string, proxyUrl?: string) => Promise<BrowserClearance | null>;
    /** Drop a cached session cookie after the source rejects it. */
    invalidateClearance?: (sessionId: string) => void;
    log?: (message: string) => void;
}

interface ConnectionSession {
    id: string;
    proxyUrl?: string;
    resolved: boolean;
    cooldownUntil: number;
    blocked: boolean;
    blocks: number;
    retryAfterMs?: number;
    gapMs: number;
    nextAllowedAt: number;
    paceChain: Promise<void>;
}

export interface ProductSearchParams {
    what?: string;
    limit?: number;
    offsetId?: string;
    brands?: string | number;
    categories?: string | number;
    country?: string;
    currency?: string;
    gender?: string;
    priceMin?: number;
    priceMax?: number;
    isDiscounted?: boolean;
    conditions?: string;
    sizes?: string;
    sort?: string;
}

export interface PaginatedProducts {
    objects: Record<string, unknown>[];
    meta: {
        limit?: number;
        end?: boolean;
        last_offset_id?: string;
        page?: number;
        original_what?: string;
        [key: string]: unknown;
    };
}

export interface DepopUser {
    id: number;
    username: string;
    bio?: string;
    first_name?: string;
    last_name?: string;
    country?: string;
    language?: string;
    website?: string;
    badge?: string;
    picture_data?: Record<string, unknown>;
    followers?: number;
    following?: number;
    items_sold?: number;
    reviews_rating?: number;
    reviews_total?: number;
    verified?: boolean;
    [key: string]: unknown;
}

function decodeText(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    return value
        .replace(/\\n/g, '\n')
        .replace(/\\r/g, '')
        .replace(/\\t/g, ' ');
}

function asRecord(value: unknown): Record<string, unknown> | null {
    return value && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null;
}

function priceOf(entry: unknown): string | null {
    const record = asRecord(entry);
    if (!record) return null;

    const total = record.total_price;
    if (typeof total === 'string' || typeof total === 'number') return String(total);

    const breakdown = asRecord(record.price_breakdown);
    const amount = breakdown ? asRecord(breakdown.price)?.amount : null;
    if (typeof amount === 'string' || typeof amount === 'number') return String(amount);

    return null;
}

function normalizeUser(raw: Record<string, unknown>): DepopUser {
    return {
        id: Number(raw.id ?? raw.user_id ?? 0),
        username: String(raw.username ?? ''),
        bio: typeof raw.bio === 'string' ? raw.bio : undefined,
        first_name: typeof raw.first_name === 'string' ? raw.first_name : undefined,
        last_name: typeof raw.last_name === 'string' ? raw.last_name : undefined,
        country: typeof raw.country === 'string' ? raw.country : undefined,
        website: typeof raw.website === 'string' ? raw.website : undefined,
        badge: typeof raw.badge === 'string' ? raw.badge : undefined,
        picture_data: asRecord(raw.picture) ?? undefined,
        followers: typeof raw.followers === 'number' ? raw.followers : undefined,
        following: typeof raw.following === 'number' ? raw.following : undefined,
        items_sold: typeof raw.items_sold === 'number' ? raw.items_sold : undefined,
        reviews_rating: typeof raw.reviews_rating === 'number' ? raw.reviews_rating : undefined,
        reviews_total: typeof raw.reviews_total === 'number' ? raw.reviews_total : undefined,
        verified: raw.verified === true,
        language: typeof raw.language === 'string' ? raw.language : undefined,
    };
}

async function sleep(ms: number): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, ms));
}

export class DepopClient {
    private readonly getProxyUrl?: (sessionId?: string) => Promise<string | undefined>;
    private readonly getClearance?: (sessionId: string, proxyUrl?: string) => Promise<BrowserClearance | null>;
    private readonly invalidateClearance?: (sessionId: string) => void;
    private readonly clearances = new Map<string, BrowserClearance>();
    private readonly maxRetries: number;
    private readonly allowDirectFallback: boolean;
    private readonly sessions: ConnectionSession[];
    private readonly log?: (message: string) => void;
    private country: DepopCountryCode;
    private lastStatus: number | undefined;
    private usedProxy = false;
    private sessionCursor = 0;
    private createdSessions = 0;
    private readonly usersById = new Map<number, DepopUser>();

    constructor(options: DepopClientOptions = {}) {
        this.getProxyUrl = options.getProxyUrl;
        this.getClearance = options.getClearance;
        this.invalidateClearance = options.invalidateClearance;
        this.maxRetries = options.maxRetries ?? 8;
        this.allowDirectFallback = options.allowDirectFallback ?? true;
        this.log = options.log;
        this.country = options.country ?? 'US';
        const sessionCount = Math.max(1, options.sessionCount ?? 2);
        this.sessions = Array.from({ length: sessionCount }, () => this.createSession());
    }

    setCountry(country: DepopCountryCode): void {
        this.country = country;
    }

    private browserHeaders(userAgent?: string): Record<string, string> {
        const language =
            this.country === 'UK' ? 'en-GB,en;q=0.9' : this.country === 'AU' ? 'en-AU,en;q=0.9' : 'en-US,en;q=0.9';
        const headers: Record<string, string> = {
            Accept: 'text/html,application/xhtml+xml',
            'Accept-Language': language,
            'User-Agent':
                userAgent ??
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        };

        // Keep client hints consistent with the user agent the cookies were issued to.
        const major = userAgent?.match(/Chrome\/(\d+)/)?.[1];
        if (major) {
            headers['sec-ch-ua'] = `"Chromium";v="${major}", "Not_A Brand";v="24"`;
            headers['sec-ch-ua-mobile'] = '?0';
            headers['sec-ch-ua-platform'] = '"Windows"';
        }

        return headers;
    }

    /**
     * Pace each session (exit IP) independently: workers waiting on different addresses
     * no longer queue behind one another, while one address keeps its own gap.
     */
    private async pace(session: ConnectionSession): Promise<void> {
        const previous = session.paceChain;
        let release!: () => void;
        session.paceChain = new Promise<void>((resolve) => {
            release = resolve;
        });

        await previous;
        try {
            const wait = session.nextAllowedAt - Date.now();
            if (wait > 0) await sleep(wait);
            session.nextAllowedAt = Date.now() + session.gapMs;
        } finally {
            release();
        }
    }

    /** Widen the gap after a refusal, relax it gradually after a success. */
    private adaptGap(session: ConnectionSession, refused: boolean): void {
        const next = Math.round(session.gapMs * (refused ? GAP_WIDEN_FACTOR : GAP_RELAX_FACTOR));
        session.gapMs = Math.min(MAX_GAP_MS, Math.max(MIN_GAP_MS, next));
    }

    private createSession(): ConnectionSession {
        this.createdSessions += 1;
        return {
            // Proxy clients accept only 0-9 a-z A-Z . _ ~ in a session id — no hyphens.
            id: `depop_${this.createdSessions}_${Math.random().toString(36).slice(2, 8)}`,
            resolved: false,
            cooldownUntil: 0,
            blocked: false,
            blocks: 0,
            gapMs: DEFAULT_GAP_MS,
            // Small stagger so fresh sessions never fire in lockstep.
            nextAllowedAt: Date.now() + Math.floor(Math.random() * DEFAULT_GAP_MS),
            paceChain: Promise.resolve(),
        };
    }

    /** Drop a refused exit IP and replace it, so the next attempt uses a new address. */
    private retireSession(session: ConnectionSession): void {
        const index = this.sessions.indexOf(session);
        if (index === -1) return;
        this.clearances.delete(session.id);
        this.sessions.splice(index, 1);
        // Never let the pool run dry — a new exit IP always replaces the retired one.
        this.sessions.push(this.createSession());
    }

    /** Prefer a session that is not cooling down and not already tried for this page. */
    private nextSession(exclude?: Set<string>): ConnectionSession {
        if (!this.sessions.length) this.sessions.push(this.createSession());
        const now = Date.now();
        const fresh = this.sessions.filter(
            (session) => session.cooldownUntil <= now && !exclude?.has(session.id),
        );
        const untried = this.sessions.filter((session) => !exclude?.has(session.id));
        const pool = fresh.length ? fresh : untried.length ? untried : this.sessions;
        const session = pool[this.sessionCursor % pool.length];
        this.sessionCursor += 1;
        return session;
    }

    private async proxyFor(session: ConnectionSession): Promise<string | undefined> {
        if (!session.resolved) {
            session.proxyUrl = await this.getProxyUrl?.(session.id);
            session.resolved = true;
        }
        if (session.proxyUrl) this.usedProxy = true;
        return session.proxyUrl;
    }

    /** Cached browser clearance for this exit IP, if hybrid mode is enabled. */
    private async clearanceFor(session: ConnectionSession): Promise<BrowserClearance | null> {
        if (!this.getClearance) return null;

        const cached = this.clearances.get(session.id);
        if (cached) return cached;

        try {
            const clearance = await this.getClearance(session.id, session.proxyUrl);
            if (clearance) this.clearances.set(session.id, clearance);
            return clearance;
        } catch {
            return null;
        }
    }

    private async tryFetch(
        url: string,
        session: ConnectionSession,
        logRetry: boolean,
    ): Promise<string | null> {
        const proxyUrl = await this.proxyFor(session);
        const clearance = await this.clearanceFor(session);
        await this.pace(session);

        try {
            const headers = this.browserHeaders(clearance?.userAgent);
            if (clearance?.cookie) headers.Cookie = clearance.cookie;

            const response = await gotScraping({
                url,
                proxyUrl,
                responseType: 'text',
                timeout: { request: 30_000 },
                throwHttpErrors: false,
                headers,
                retry: { limit: 0 },
                useHeaderGenerator: false,
            });

            const status = response.statusCode ?? 0;
            this.lastStatus = status;

            if (status === 200) {
                this.adaptGap(session, false);
                return unescapeEmbedded(String(response.body ?? ''));
            }
            if (status === 404) throw new DepopApiError('Not found', 404, false);

            if (RETRYABLE_STATUS.has(status)) {
                if (status === 403) {
                    session.blocked = true;
                    this.clearances.delete(session.id);
                    this.invalidateClearance?.(session.id);
                }
                this.adaptGap(session, true);
                session.retryAfterMs = this.readRetryAfter(response.headers);
                if (logRetry) this.log?.('Busy — retrying shortly…');
                return null;
            }

            throw new DepopApiError('Request failed', status, status >= 500);
        } catch (error) {
            if (error instanceof DepopApiError) throw error;
            if (logRetry) this.log?.('Request failed — retrying…');
            return null;
        }
    }

    /** Honour a server-supplied Retry-After (seconds), capped so a run never stalls. */
    private readRetryAfter(headers: unknown): number | undefined {
        const bag = headers as Record<string, string | string[] | undefined>;
        const raw = bag?.['retry-after'];
        const value = Array.isArray(raw) ? raw[0] : raw;
        if (!value) return undefined;

        const seconds = Number.parseInt(value, 10);
        if (Number.isFinite(seconds) && seconds > 0) return Math.min(seconds * 1000, 20_000);

        const date = Date.parse(value);
        if (Number.isFinite(date)) return Math.min(Math.max(date - Date.now(), 1000), 20_000);
        return undefined;
    }

    /** Read one public page with sticky sessions and increasing backoff between attempts. */
    private async fetchPage(path: string): Promise<string> {
        const url = path.startsWith('http') ? path : `${WEB_BASE}${path.startsWith('/') ? path : `/${path}`}`;

        const tried = new Set<string>();

        for (let attempt = 1; attempt <= this.maxRetries; attempt += 1) {
            const session = this.nextSession(tried);
            tried.add(session.id);
            session.retryAfterMs = undefined;
            const body = await this.tryFetch(url, session, attempt === 1);
            if (body !== null) return body;

            if (session.blocked) {
                session.blocked = false;
                session.blocks += 1;
                // A second refusal on one exit IP means it is likely a bad address, not a blip.
                if (session.blocks >= 2) this.retireSession(session);
            }

            const delay =
                session.retryAfterMs ??
                (RETRY_DELAYS_MS[Math.min(attempt - 1, RETRY_DELAYS_MS.length - 1)] +
                    Math.floor(Math.random() * 500));
            session.cooldownUntil = Math.max(session.cooldownUntil, Date.now() + delay);
            await sleep(delay);
        }

        // Alternate routing as a last resort — some networks are challenged where the proxy is not.
        if (this.usedProxy && this.allowDirectFallback) {
            this.log?.('Switching connection routing — retrying');
            const direct: ConnectionSession = {
                id: 'direct',
                resolved: true,
                cooldownUntil: 0,
                blocked: false,
                blocks: 0,
                gapMs: DEFAULT_GAP_MS,
                nextAllowedAt: 0,
                paceChain: Promise.resolve(),
            };
            const body = await this.tryFetch(url, direct, false);
            if (body !== null) return body;
        }

        throw new DepopApiError('Unavailable', this.lastStatus, true);
    }

    /** Normalize a catalog item into the shared record shape. */
    private normalizeProduct(
        raw: Record<string, unknown>,
        sellerUsername?: string | null,
        priceOverride?: string | null,
        currencyOverride?: string | null,
    ): Record<string, unknown> {
        const attributes = asRecord(raw.attributes) ?? {};
        const pricing = asRecord(raw.pricing);
        const currentEntry = pricing ? asRecord(pricing.current_price) : null;
        const originalEntry = pricing ? asRecord(pricing.original_price) : null;

        const current = priceOf(currentEntry) ?? priceOverride ?? null;
        const original = priceOf(originalEntry) ?? priceOverride ?? null;
        const currency =
            (pricing && typeof pricing.currency === 'string' ? pricing.currency : null) ?? currencyOverride ?? null;
        const shippingAmount = asRecord(asRecord(currentEntry?.price_breakdown)?.shipping)?.amount ?? null;
        const shippingId = asRecord(raw.shipping_method)?.shipping_id;
        const isReduced = pricing?.is_reduced === true;
        const activeStatus = typeof raw.active_status === 'string' ? raw.active_status : null;

        return {
            id: raw.id,
            slug: raw.slug,
            description: decodeText(raw.description),
            brand: typeof raw.brand_name === 'string' ? raw.brand_name : (attributes.brand ?? null),
            brand_id: raw.brand_id,
            condition: attributes.condition ?? null,
            colour: Array.isArray(attributes.colour) ? attributes.colour : null,
            group: attributes.group ?? raw.category_name ?? null,
            product_type: attributes.product_type ?? null,
            sizes: Array.isArray(raw.sizes)
                ? raw.sizes
                : Array.isArray(raw.variants_all)
                  ? raw.variants_all.map((variant) => ({ name: asRecord(variant)?.variant ?? null }))
                  : undefined,
            likes: raw.like_count,
            likers_count: raw.like_count,
            pictures_data: raw.pictures,
            prices: {
                current_price:
                    current != null
                        ? { price: current, price_break_down: { shipping: { amount: shippingAmount } } }
                        : undefined,
                original_price: original != null ? { price: original } : undefined,
                discounted_price: isReduced && current != null ? { price: current } : undefined,
            },
            price_currency: currency,
            national_shipping_cost: shippingAmount,
            quantity: raw.listed_quantity,
            status: activeStatus === 'active' ? 'ONSALE' : raw.status,
            active_status: activeStatus,
            pub_date: raw.pub_date ?? null,
            user_data: sellerUsername ? { username: sellerUsername } : undefined,
            shipping_methods: shippingId ? [{ shipping_id: shippingId }] : null,
            address: raw.location ?? null,
            country: raw.country ?? null,
        };
    }

    async searchProducts(params: ProductSearchParams): Promise<PaginatedProducts> {
        const url = new URL(`${WEB_BASE}/search/`);
        if (params.what) url.searchParams.set('q', params.what);
        if (params.sort) url.searchParams.set('sort', params.sort);
        if (params.offsetId) url.searchParams.set('cursor', params.offsetId);

        const payload = extractCatalogPage(await this.fetchPage(url.toString()));
        if (!payload) {
            this.log?.('No results on this page — continuing');
            return { objects: [], meta: { end: true } };
        }

        const objects = payload.objects.map((raw) => this.normalizeProduct(raw));
        const limited = params.limit ? objects.slice(0, params.limit) : objects;

        return {
            objects: limited,
            meta: {
                limit: limited.length,
                end: !payload.hasMore || !payload.cursor,
                last_offset_id: payload.cursor ?? undefined,
                total_available: payload.totalCount ?? undefined,
            },
        };
    }

    async getProduct(idOrSlug: string | number): Promise<Record<string, unknown>> {
        const slug = String(idOrSlug).trim();
        if (!slug) throw new DepopApiError('Not found', 404, false);

        const text = await this.fetchPage(`${WEB_BASE}/products/${encodeURIComponent(slug)}/`);
        const product = findEmbeddedObject(
            text,
            `"slug":"${slug}"`,
            (value) => value.slug === slug && Boolean(value.id),
        );

        if (!product) throw new DepopApiError('Not found', 404, false);

        const seller = asRecord(product.seller);
        const structured = extractJsonLd(text).find((block) => block['@type'] === 'Product');
        const offer = asRecord(structured?.offers);
        const price =
            offer && (typeof offer.price === 'string' || typeof offer.price === 'number')
                ? String(offer.price)
                : null;
        const currency = offer && typeof offer.priceCurrency === 'string' ? offer.priceCurrency : null;

        return this.normalizeProduct(
            product,
            seller && typeof seller.username === 'string' ? seller.username : null,
            price,
            currency,
        );
    }

    async resolveUsername(username: string): Promise<DepopUser | null> {
        const handle = username.replace(/^@/, '').trim();
        if (!handle) return null;

        let text: string;
        try {
            text = await this.fetchPage(`${WEB_BASE}/${encodeURIComponent(handle)}/`);
        } catch (error) {
            if (error instanceof DepopApiError && error.statusCode === 404) return null;
            throw error;
        }

        const direct = asRecord(parseValueAfter(text, text.indexOf('"seller":')));
        const candidate =
            direct && String(direct.username ?? '').toLowerCase() === handle.toLowerCase()
                ? direct
                : findEmbeddedObject(
                      text,
                      `"username":"${handle}"`,
                      (value) =>
                          String(value.username ?? '').toLowerCase() === handle.toLowerCase() && Boolean(value.id),
                  );

        if (!candidate) return null;

        const user = normalizeUser(candidate);
        if (user.id) this.usersById.set(user.id, user);
        return user;
    }

    async getUser(userId: number | string): Promise<DepopUser> {
        const id = Number(userId);
        const cached = this.usersById.get(id);
        if (cached) return cached;
        throw new DepopApiError('Not found', 404, false);
    }
}
