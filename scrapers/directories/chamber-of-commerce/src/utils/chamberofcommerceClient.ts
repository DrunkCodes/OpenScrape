/**
 * Collection client.
 *
 * Sticky-session pool: each slot keeps its own paired session state, so a warm
 * session stays together — rotating the route while reusing state is what
 * causes false busy responses. When the source answers with a busy or
 * verification page the slot is retired, a fresh route is taken, and the page
 * is retried; a genuinely missing page is reported as missing and never
 * retried.
 *
 * Keyword → catalog resolution runs on the directory's own published category
 * index: suggestions for the typed keyword, then the city's category tree,
 * cached per city so extra keywords in the same city cost nothing.
 *
 * Error hygiene: failures surface only as the fixed sentences in
 * utils/safeLog.ts. Raw library errors, addresses, and route details never
 * leave this class.
 */

import { gotScraping } from 'got-scraping';
import { CookieJar } from 'tough-cookie';
import { FailureMessages, safeFailureMessage } from './safeLog.js';
import { sleep } from './concurrency.js';
import {
    parseCards,
    parseCategorySuggestions,
    parseChildCategories,
    parseCitySuggestions,
    parsePlaceSuggestions,
    parseProfilePage,
    parseSubCategories,
    type CitySuggestion,
    type TaxonomyLink,
} from './parse.js';
import {
    catalogPageUrl,
    cityPath,
    directoryUrl,
    labelFromCitySlug,
    slugify,
    titleFromSlug,
    SITE_ORIGIN,
} from './slugs.js';
import {
    contactPagePaths,
    extractContactsFromHtml,
    mergeContacts,
    normalizeWebsiteUrl,
    type WebsiteContactResult,
} from './websiteContact.js';

const MAX_FETCH_ATTEMPTS = 6;
const REQUEST_TIMEOUT_MS = 45_000;
const EXTERNAL_TIMEOUT_MS = 12_000;
const MAX_RESPONSE_BYTES = 4_000_000;
const EXTERNAL_MAX_RESPONSE_BYTES = 600_000;
/** Business pages consulted while discovering one keyword's category path. */
const MAX_DISCOVERY_TARGETS = 3;
/** Direct catalog candidates tried from the directory's own suggestions. */
const MAX_DIRECT_CANDIDATES = 3;
/** Steps a business's category trail is walked up while resolving a keyword. */
const MAX_TRAIL_STEPS_UP = 2;

const HEADERS: Record<string, string> = {
    'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
    'sec-ch-ua': '"Chromium";v="131", "Not_A Brand";v="24", "Google Chrome";v="131"',
    'sec-ch-ua-mobile': '?0',
    'sec-ch-ua-platform': '"Windows"',
    'sec-fetch-dest': 'document',
    'sec-fetch-mode': 'navigate',
    'sec-fetch-site': 'same-origin',
    'sec-fetch-user': '?1',
    'Upgrade-Insecure-Requests': '1',
};

export interface FetchResult {
    ok: boolean;
    status: number;
    body: string;
    finalUrl: string;
    /** The page exists but could not be read this time. */
    transient: boolean;
}

export interface ChamberClientOptions {
    /** Returns a sticky route for a new session (called once per pool slot). */
    getProxyUrl?: () => string | Promise<string | undefined>;
    poolSize?: number;
    delayBetweenRequestsMs?: number;
    log?: (message: string) => void;
}

interface PoolEntry {
    jar: CookieJar;
    proxyUrl?: string;
    fails: number;
}

export interface CityTarget {
    id: string;
    slug: string;
    name: string;
    /** Catalog URL for the city itself. */
    url: string;
}

export interface ResolvedListing {
    /** Catalog page whose businesses answer the keyword. */
    url: string;
    /** Category the page represents, when one was matched. */
    category: string | null;
    /** Category path inside the catalog, when one was matched. */
    categoryPath: string | null;
    city: CityTarget;
    match: 'exact' | 'catalog' | 'city';
    /** First catalog page when resolution already read it — avoids a second read. */
    firstPageBody: string | null;
}

function looksBusy(body: string, status: number): boolean {
    if (status === 403 || status === 429) return true;
    if (status === 502 || status === 503 || status === 504) return true;
    if (!body) return true;
    if (/just a moment|attention required|checking your browser|cf-mitigated/i.test(body.slice(0, 4_000))) return true;
    return false;
}

function looksMissing(body: string): boolean {
    return /<title>[^<]*error[^<]*<\/title>/i.test(body.slice(0, 4_000));
}

/** US state / territory name forms used by the catalog's address paths. */
const STATE_SLUGS: Record<string, string> = {
    AL: 'alabama', AK: 'alaska', AZ: 'arizona', AR: 'arkansas', CA: 'california', CO: 'colorado',
    CT: 'connecticut', DE: 'delaware', DC: 'district-of-columbia', FL: 'florida', GA: 'georgia',
    HI: 'hawaii', ID: 'idaho', IL: 'illinois', IN: 'indiana', IA: 'iowa', KS: 'kansas', KY: 'kentucky',
    LA: 'louisiana', ME: 'maine', MD: 'maryland', MA: 'massachusetts', MI: 'michigan', MN: 'minnesota',
    MS: 'mississippi', MO: 'missouri', MT: 'montana', NE: 'nebraska', NV: 'nevada', NH: 'new-hampshire',
    NJ: 'new-jersey', NM: 'new-mexico', NY: 'new-york', NC: 'north-carolina', ND: 'north-dakota',
    OH: 'ohio', OK: 'oklahoma', OR: 'oregon', PA: 'pennsylvania', RI: 'rhode-island',
    SC: 'south-carolina', SD: 'south-dakota', TN: 'tennessee', TX: 'texas', UT: 'utah', VT: 'vermont',
    VA: 'virginia', WA: 'washington', WV: 'west-virginia', WI: 'wisconsin', WY: 'wyoming',
};

/**
 * Address path straight from a typed "City, ST" location, without a lookup.
 * Returns null when the location is not a US city + state pair.
 */
export function cityPathFromLocation(location: string): { path: string; name: string } | null {
    const match = location.trim().match(/^(.+?)[,\s]+([A-Za-z]{2})(?:\s+\d{5}(?:-\d{4})?)?$/);
    if (!match) return null;
    const city = slugify(match[1]);
    const state = STATE_SLUGS[match[2].toUpperCase()];
    if (!city || !state) return null;
    return { path: `${state}/${city}`, name: `${match[1].trim()}, ${match[2].toUpperCase()}` };
}

/** Normalized tokens used for keyword ↔ category matching. */
function tokens(value: string): string[] {
    return slugify(value)
        .split('-')
        .filter((token) => token.length > 2 && !['and', 'the', 'for', 'near', 'shop', 'store'].includes(token));
}

/** Shared-prefix length that makes two tokens the same trade ("plumber" ↔ "plumbing"). */
const STEM_LENGTH = 5;

/** True when two tokens describe the same trade, allowing simple word forms. */
export function tokenMatches(left: string, right: string): boolean {
    if (left === right) return true;
    if (left.length < STEM_LENGTH || right.length < STEM_LENGTH) return false;
    return left.slice(0, STEM_LENGTH) === right.slice(0, STEM_LENGTH);
}

/**
 * True when a category slug and a typed keyword name the same trade — matching
 * whole slugs first, then any word inside a multi-word category ("attorney" ↔
 * "personal-injury-attorney", "restaurant" ↔ "indian-restaurant").
 */
export function isSameTrade(slug: string, candidate: string): boolean {
    if (!slug || !candidate) return false;
    if (slug === candidate || tokenMatches(slug, candidate)) return true;
    const slugWords = slug.split('-').filter(Boolean);
    const candidateWords = candidate.split('-').filter(Boolean);
    return candidateWords.some((word) => slugWords.some((slugWord) => tokenMatches(word, slugWord)));
}

export class ChamberClient {
    private readonly getProxyUrlFn?: () => string | Promise<string | undefined>;
    private readonly poolSize: number;
    private readonly delayMs: number;
    private readonly log?: (message: string) => void;
    private pool: PoolEntry[] = [];
    private nextPool = 0;
    /** Category index per city, built on demand and reused across tasks. */
    private readonly childIndex = new Map<string, TaxonomyLink[]>();
    /** Keyword + city → resolved catalog page, so repeat tasks cost nothing. */
    private readonly listingCache = new Map<string, ResolvedListing | null>();
    private warmUpPromise: Promise<void> | null = null;

    constructor(options: ChamberClientOptions = {}) {
        this.getProxyUrlFn = options.getProxyUrl;
        this.poolSize = Math.max(1, options.poolSize ?? 4);
        this.delayMs = Math.max(0, options.delayBetweenRequestsMs ?? 250);
        this.log = options.log;
    }

    private async ensurePool(): Promise<void> {
        while (this.pool.length < this.poolSize) {
            const proxyUrl = await Promise.resolve(this.getProxyUrlFn?.()).catch(() => undefined);
            this.pool.push({ jar: new CookieJar(), proxyUrl: proxyUrl ?? undefined, fails: 0 });
        }
    }

    private async pickEntry(): Promise<PoolEntry> {
        await this.ensurePool();
        const sorted = [...this.pool].sort((a, b) => a.fails - b.fails);
        const entry = sorted[this.nextPool % sorted.length] ?? this.pool[0]!;
        this.nextPool += 1;
        return entry;
    }

    private async retireEntry(entry: PoolEntry): Promise<void> {
        entry.fails += 1;
        entry.jar = new CookieJar();
        entry.proxyUrl = (await Promise.resolve(this.getProxyUrlFn?.()).catch(() => undefined)) ?? undefined;
    }

    /** A live route for auxiliary lookups (reuses pool sessions). */
    async getProxyUrl(): Promise<string | undefined> {
        await this.ensurePool();
        const entry = this.pool[this.nextPool % this.pool.length];
        return entry?.proxyUrl;
    }

    /**
     * Establish one warm session so the first catalog page is served from a
     * cookie-carrying visitor instead of a cold one. The same in-flight
     * promise is shared, so callers can start it early and await it late.
     */
    warmUp(): Promise<void> {
        this.warmUpPromise ??= this.establishSession();
        return this.warmUpPromise;
    }

    private async establishSession(): Promise<void> {
        try {
            const res = await this.fetchHtml(`${SITE_ORIGIN}/`);
            if (res.ok) this.log?.('Session ready');
        } catch {
            /* collection still attempts with whatever it has */
        }
    }

    /**
     * Read one page, rotating the session when the source pushes back.
     * `pace` overrides the configured politeness delay for bounded, cached
     * batches such as building a city's category index.
     */
    async fetchHtml(url: string, options: { pace?: number } = {}): Promise<FetchResult> {
        let last: FetchResult = { ok: false, status: 0, body: '', finalUrl: url, transient: true };
        const paceMs = Math.max(0, options.pace ?? this.delayMs);

        for (let attempt = 1; attempt <= MAX_FETCH_ATTEMPTS; attempt += 1) {
            const entry = await this.pickEntry();
            if (paceMs > 0) await sleep(paceMs + Math.floor(Math.random() * 300));

            try {
                const response = await gotScraping({
                    url,
                    proxyUrl: entry.proxyUrl,
                    headers: { ...HEADERS, Referer: `${SITE_ORIGIN}/` },
                    timeout: { request: REQUEST_TIMEOUT_MS },
                    retry: { limit: 0 },
                    throwHttpErrors: false,
                    cookieJar: entry.jar,
                    useHeaderGenerator: false,
                    followRedirect: true,
                });
                const status = response.statusCode ?? 0;
                const body = String(response.body ?? '');
                const finalUrl = String(response.url ?? url);

                if (body.length > MAX_RESPONSE_BYTES) {
                    last = { ok: false, status, body: '', finalUrl, transient: true };
                    await this.retireEntry(entry);
                    continue;
                }

                // A page that genuinely does not exist is a result, not a failure.
                if (status === 404 || status === 410 || (status === 200 && looksMissing(body))) {
                    entry.fails = Math.max(0, entry.fails - 1);
                    return { ok: false, status, body, finalUrl, transient: false };
                }

                if (looksBusy(body, status)) {
                    this.log?.(FailureMessages.busy);
                    await this.retireEntry(entry);
                    await sleep(300 * attempt + Math.floor(Math.random() * 400));
                    last = { ok: false, status, body: '', finalUrl, transient: true };
                    continue;
                }

                if (status >= 400) {
                    await this.retireEntry(entry);
                    await sleep(600 * attempt);
                    last = { ok: false, status, body, finalUrl, transient: true };
                    continue;
                }

                entry.fails = Math.max(0, entry.fails - 1);
                return { ok: true, status, body, finalUrl, transient: false };
            } catch (error) {
                await this.retireEntry(entry);
                await sleep(Math.min(600 * attempt, 2_500));
                last = { ok: false, status: 0, body: '', finalUrl: url, transient: true };
                this.log?.(safeFailureMessage(error));
            }
        }

        return last;
    }

    /** Small JSON surface used for location + keyword suggestions. */
    private async fetchJson(url: string): Promise<string | null> {
        for (let attempt = 1; attempt <= 3; attempt += 1) {
            const entry = await this.pickEntry();
            try {
                const response = await gotScraping({
                    url,
                    proxyUrl: entry.proxyUrl,
                    cookieJar: entry.jar,
                    headers: {
                        ...HEADERS,
                        Accept: 'application/json, text/javascript, */*; q=0.01',
                        'X-Requested-With': 'XMLHttpRequest',
                    },
                    timeout: { request: 30_000 },
                    retry: { limit: 0 },
                    throwHttpErrors: false,
                    useHeaderGenerator: false,
                });
                const status = response.statusCode ?? 0;
                const body = String(response.body ?? '');
                if (status === 200 && !looksBusy(body, status) && body.trim().startsWith('{')) {
                    entry.fails = Math.max(0, entry.fails - 1);
                    return body;
                }
                await this.retireEntry(entry);
            } catch {
                await this.retireEntry(entry);
            }
            await sleep(250 * attempt);
        }
        return null;
    }

    /** Best city match for a typed location. */
    async resolveCity(location: string): Promise<CityTarget | null> {
        const queries = [...new Set([location.trim(), location.split(',')[0]?.trim() ?? ''].filter(Boolean))];
        for (const query of queries) {
            const body = await this.fetchJson(`${SITE_ORIGIN}/search/citystatesearch?where=${encodeURIComponent(query)}`);
            if (!body) continue;
            const suggestions = parseCitySuggestions(body);
            const best = pickCity(suggestions, location);
            if (best) {
                return {
                    id: best.id,
                    slug: best.slug,
                    name: best.name,
                    url: directoryUrl(cityPath(best.slug)),
                };
            }
        }
        return null;
    }

    /** Reads a candidate catalog page and reports whether it carries a catalog. */
    private async readCatalog(url: string): Promise<{ exists: boolean; body: string }> {
        const res = await this.fetchHtml(url);
        if (!res.ok) return { exists: false, body: '' };
        const exists =
            /PlaceID=/.test(res.body) || /"@type": "ItemList"/.test(res.body) || /business-directory\//.test(res.body);
        return { exists, body: exists ? res.body : '' };
    }

    /** Try one catalog address; returns its page when it carries a catalog. */
    private async tryCatalog(paths: string[]): Promise<{ url: string; body: string } | null> {
        const url = directoryUrl(paths);
        const page = await this.readCatalog(url);
        return page.exists ? { url, body: page.body } : null;
    }

    /**
     * Discover the published category trail of a keyword from a real business
     * page: its trail names the exact catalog branch that business sits in.
     * Bounded to a few reads, and it never scans a whole city.
     */
    private async discoverCategoryTrail(
        city: CityTarget,
        keyword: string,
        suggestionSlugs: Set<string>,
        placeSlugs: string[],
    ): Promise<{ trail: string[]; category: string } | null> {
        const profiles: string[] = placeSlugs.map((slug) => `/${slug}`);

        // No suggestion carried a business page: the city catalog's own cards
        // are equally good — pick ones whose category matches the keyword.
        if (!profiles.length) {
            const cityPage = await this.readCatalog(city.url);
            if (cityPage.exists) {
                for (const card of parseCards(cityPage.body)) {
                    const leaf = card.profileUrl?.split('/').filter(Boolean).slice(-2, -1)[0] ?? '';
                    const related = [slugify(keyword), ...suggestionSlugs].some(
                        (candidate) => candidate && isSameTrade(leaf, candidate),
                    );
                    if (related && card.profileUrl) profiles.push(card.profileUrl);
                    if (profiles.length >= MAX_DISCOVERY_TARGETS) break;
                }
            }
        }

        for (const profilePath of profiles.slice(0, MAX_DISCOVERY_TARGETS)) {
            const url = profilePath.startsWith('http') ? profilePath : `${SITE_ORIGIN}${profilePath}`;
            const res = await this.fetchHtml(url);
            if (!res.ok) continue;
            const profile = parseProfilePage(res.body, url);
            const trail = profile.categoryPath;
            if (!trail.length) continue;

            // The business's own trail names the branch it is published under.
            // Walk it from the most specific page up, so the page that lists
            // the trade is found even when the deepest step is not published.
            const floor = Math.max(1, trail.length - MAX_TRAIL_STEPS_UP);
            for (let take = trail.length; take >= floor; take -= 1) {
                const found = await this.tryCatalog([cityPath(city.slug), ...trail.slice(0, take)]);
                if (!found) continue;
                return {
                    trail: trail.slice(0, take),
                    category:
                        take === trail.length
                            ? profile.categories[profile.categories.length - 1] ?? keyword
                            : titleFromSlug(trail[take - 1] ?? '') || keyword,
                };
            }

            // Many trades are also published directly under the city, even when
            // the business's own trail runs deeper than one step.
            const leaf = trail[trail.length - 1] ?? '';
            if (leaf && trail.length > 1) {
                const found = await this.tryCatalog([cityPath(city.slug), leaf]);
                if (found) return { trail: [leaf], category: titleFromSlug(leaf) || keyword };
            }
        }
        return null;
    }

    /**
     * Resolve a keyword + location into the catalog page whose businesses
     * answer it:
     *   1. the keyword itself as a category address (top-level categories);
     *   2. the directory's own category suggestions for that keyword;
     *   3. the published category trail of a real business of that kind;
     *   4. the city's own top-level categories, matched by label;
     *   5. the city catalog itself, when nothing matches.
     */
    async resolveListing(keyword: string, location: string): Promise<ResolvedListing | null> {
        const cacheKey = `${keyword.toLowerCase()}|${location.toLowerCase()}`;
        const cached = this.listingCache.get(cacheKey);
        if (cached !== undefined) return cached;

        const resolved = await this.resolveListingUncached(keyword, location);
        this.listingCache.set(cacheKey, resolved);
        return resolved;
    }

    private async resolveListingUncached(keyword: string, location: string): Promise<ResolvedListing | null> {
        const keywordSlug = slugify(keyword);
        const direct = cityPathFromLocation(location);

        // Fast path: a typed "City, ST" plus a keyword that names a category
        // outright resolves in a single read, with no lookup hop.
        if (direct && keywordSlug) {
            const found = await this.tryCatalog([direct.path, keywordSlug]);
            if (found) {
                return {
                    url: found.url,
                    category: titleFromSlug(keywordSlug),
                    categoryPath: keywordSlug,
                    city: { id: '', slug: direct.path, name: direct.name, url: directoryUrl(direct.path) },
                    match: 'exact',
                    firstPageBody: found.body,
                };
            }
        }

        const city = await this.resolveCity(location);
        if (!city) return null;

        const body = await this.fetchJson(
            `${SITE_ORIGIN}/search/businesssearch?what=${encodeURIComponent(keyword)}&cityId=${encodeURIComponent(city.id)}`,
        );
        const suggestions = body ? parseCategorySuggestions(body) : [];
        const placeSlugs = (body ? parsePlaceSuggestions(body) : [])
            .map((place) => place.slug)
            // Prefer businesses in the city being searched.
            .sort((a, b) => Number(!a.includes(city.slug)) - Number(!b.includes(city.slug)));
        const suggestionSlugs = new Set(suggestions.map((suggestion) => suggestion.slug));

        const candidates = [
            ...suggestions.map((suggestion) => ({ slug: suggestion.slug, name: suggestion.name })),
            ...(keywordSlug ? [{ slug: keywordSlug, name: titleFromSlug(keywordSlug) }] : []),
        ].filter((candidate, index, all) => all.findIndex((entry) => entry.slug === candidate.slug) === index);

        for (const candidate of candidates.slice(0, MAX_DIRECT_CANDIDATES)) {
            const found = await this.tryCatalog([cityPath(city.slug), candidate.slug]);
            if (found) {
                return {
                    url: found.url,
                    category: candidate.name,
                    categoryPath: candidate.slug,
                    city,
                    match: 'exact',
                    firstPageBody: found.body,
                };
            }
        }

        const discovered = await this.discoverCategoryTrail(city, keyword, suggestionSlugs, placeSlugs);
        if (discovered) {
            return {
                url: directoryUrl([cityPath(city.slug), ...discovered.trail]),
                category: discovered.category,
                categoryPath: discovered.trail.join('/'),
                city,
                match: 'catalog',
                firstPageBody: null,
            };
        }

        // The city's own top-level categories, matched by label.
        const cityPage = await this.readCatalog(city.url);
        if (cityPage.exists) {
            const level1 = parseChildCategories(cityPage.body, city.url);
            const best = pickCategory(level1, keyword, suggestions.map((suggestion) => suggestion.name));
            if (best) {
                const found = await this.tryCatalog([best.url.replace(/^\/business-directory\//, '')]);
                if (found) {
                    return {
                        url: found.url,
                        category: best.name,
                        categoryPath: best.url,
                        city,
                        match: 'catalog',
                        firstPageBody: found.body,
                    };
                }
            }
            return { url: city.url, category: null, categoryPath: null, city, match: 'city', firstPageBody: cityPage.body };
        }

        return { url: city.url, category: null, categoryPath: null, city, match: 'city', firstPageBody: null };
    }

    /** Deepest published sub-categories of a catalog page (lazily fetched). */
    async subCategoriesOf(pageUrl: string): Promise<TaxonomyLink[]> {
        const cached = this.childIndex.get(pageUrl);
        if (cached) return cached;
        const res = await this.fetchHtml(pageUrl);
        if (!res.ok) return [];
        const children = parseSubCategories(res.body);
        this.childIndex.set(pageUrl, children);
        return children;
    }

    /** First page of a catalog listing (page numbering handled by callers). */
    pageUrl(listingUrl: string, page: number): string {
        return catalogPageUrl(listingUrl, page);
    }

    /** Any external page — used for website contact discovery. Best effort. */
    async fetchExternal(url: string, timeoutMs = EXTERNAL_TIMEOUT_MS): Promise<string | null> {
        const target = normalizeWebsiteUrl(url);
        if (!target) return null;
        try {
            const proxyUrl = await this.getProxyUrl();
            const response = await gotScraping({
                url: target,
                proxyUrl,
                timeout: { request: timeoutMs },
                retry: { limit: 1 },
                throwHttpErrors: false,
                useHeaderGenerator: true,
                headerGeneratorOptions: { browsers: [{ name: 'chrome' }], devices: ['desktop'] },
                headers: { 'Accept-Language': 'en-US,en;q=0.9' },
            });
            const status = response.statusCode ?? 0;
            if (status >= 400) return null;
            const html = String(response.body ?? '');
            if (html.length < 200) return null;
            return html.length > EXTERNAL_MAX_RESPONSE_BYTES ? html.slice(0, EXTERNAL_MAX_RESPONSE_BYTES) : html;
        } catch {
            return null;
        }
    }

    /**
     * Contact details from a business's own website: homepage first, then the
     * usual contact pages when the homepage is not enough. Every step is
     * best-effort — an unreachable site simply yields less.
     */
    async fetchWebsiteContacts(website: string): Promise<WebsiteContactResult> {
        const target = normalizeWebsiteUrl(website);
        if (!target) return { emails: [], phones: [], socials: {} };

        const homepage = await this.fetchExternal(target);
        if (!homepage) return { emails: [], phones: [], socials: {} };
        const merged = [extractContactsFromHtml(homepage)];
        if (merged[0]!.emails.length || merged[0]!.phones.length) return mergeContacts(...merged);

        let origin: string;
        try {
            origin = new URL(target).origin;
        } catch {
            return mergeContacts(...merged);
        }
        for (const path of contactPagePaths()) {
            if (merged.some((source) => source.emails.length)) break;
            const page = await this.fetchExternal(`${origin}${path}`, 8_000);
            if (!page) continue;
            merged.push(extractContactsFromHtml(page));
        }
        return mergeContacts(...merged);
    }

    async dispose(): Promise<void> {
        this.pool = [];
        this.childIndex.clear();
        this.listingCache.clear();
    }
}

/** Best city suggestion for a typed location ("Los Angeles, CA"). */
export function pickCity(suggestions: CitySuggestion[], location: string): CitySuggestion | null {
    if (!suggestions.length) return null;
    const wanted = tokens(location);
    const wantedState = location.match(/,\s*([A-Za-z ]{2,})\s*\d*$/)?.[1]?.trim();

    let best: { suggestion: CitySuggestion; score: number } | null = null;
    for (const suggestion of suggestions) {
        const nameTokens = tokens(suggestion.name);
        const overlap = wanted.filter((token) => nameTokens.includes(token)).length;
        let score = overlap * 10;
        if (wantedState && suggestion.name.toLowerCase().startsWith(wantedState.toLowerCase())) score += 8;
        // Prefer the shortest matching city name ("Los Angeles" over "East Los Angeles").
        score -= Math.max(0, nameTokens.length - wanted.length);
        if (!best || score > best.score) best = { suggestion, score };
    }
    return best ? best.suggestion : null;
}

/** Best category label for a keyword, preferring deeper and more specific matches. */
export function pickCategory(
    links: TaxonomyLink[],
    keyword: string,
    suggestedNames: string[],
): TaxonomyLink | null {
    if (!links.length) return null;
    const keywordTokens = tokens(keyword);
    const keywordSlug = slugify(keyword);
    const suggestionSlugs = new Set(suggestedNames.flatMap((name) => [slugify(name), ...tokens(name)]));

    let best: { link: TaxonomyLink; score: number } | null = null;
    for (const link of links) {
        const name = link.name.toLowerCase();
        const slug = link.url.split('/').filter(Boolean).pop()?.toLowerCase() ?? '';
        const nameTokens = tokens(link.name);
        const depth = link.url.split('/').filter(Boolean).length;

        let score = 0;
        if (slug === keywordSlug) score += 100;
        if (suggestionSlugs.has(slug) || suggestionSlugs.has(name)) score += 45;
        const overlap = keywordTokens.filter(
            (token) => nameTokens.some((candidate) => tokenMatches(token, candidate)) || slug.includes(token),
        ).length;
        if (keywordTokens.length && overlap === keywordTokens.length) score += 40;
        else if (overlap) score += overlap * 12;
        if (score === 0) continue;
        // Deeper pages are the more specific answer for the same keyword.
        score += depth * 3;
        if (link.count) score += Math.min(6, Math.log10(link.count + 1) * 2);

        if (!best || score > best.score) best = { link, score };
    }

    // A weak match is worse than the city-wide catalog.
    return best && best.score >= 20 ? best.link : null;
}

export { labelFromCitySlug };
