import { load } from 'cheerio';
import { resolveLocale } from '../config/locales.js';
import type { PartialBusinessProfile } from '../types.js';
import {
    decodeHtmlEntities,
    parseBizIdFromUrl,
    parseEncBizId,
    parsePhone,
    parseRating,
    parseReviewCount,
} from '../utils/parsing.js';

export type ParsedSearchBusiness = PartialBusinessProfile & {
    position: number;
    page: number;
    isAd: boolean;
    snippet: string | null;
    distanceMiles: number | null;
    hoursSummary: string | null;
};

interface SearchParseOptions {
    page?: number;
    startPosition?: number;
    locale?: string;
}

interface SearchResultComponent {
    bizId?: string;
    isAd?: boolean;
    ranking?: number | null;
    searchResultBusiness?: Record<string, unknown>;
}

const HYPERNOVA_SCRIPT_RE =
    /<script[^>]*data-hypernova-key="[^"]*"[^>]*type="application\/json"[^>]*>([\s\S]*?)<\/script>/gi;
const NEXT_DATA_RE =
    /<script[^>]*id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i;
const REACT_ROOT_PROPS_RE =
    /<script[^>]*data-id=["']react-root-props["'][^>]*>([\s\S]*?)<\/script>/i;

function safeJsonParse(text: string): unknown | null {
    try {
        return JSON.parse(text);
    } catch {
        return null;
    }
}

function cleanEmbeddedJson(raw: string): string {
    return raw
        .replace(/^<!--/, '')
        .replace(/-->$/, '')
        .trim();
}

function extractReactRootProps(html: string): unknown | null {
    const match = html.match(REACT_ROOT_PROPS_RE);
    if (!match?.[1]) return null;

    let text = match[1].trim();
    const prefix = 'react_root_props = ';
    if (text.includes(prefix)) {
        text = text.split(prefix).pop() ?? text;
    }
    text = text.replace(/;\s*$/, '').trim();
    return safeJsonParse(text);
}

function extractHypernovaPayloads(html: string): unknown[] {
    const payloads: unknown[] = [];
    for (const match of html.matchAll(HYPERNOVA_SCRIPT_RE)) {
        const parsed = safeJsonParse(cleanEmbeddedJson(match[1] ?? ''));
        if (parsed) payloads.push(parsed);
    }
    return payloads;
}

function extractNextData(html: string): unknown | null {
    const match = html.match(NEXT_DATA_RE);
    if (!match?.[1]) return null;
    return safeJsonParse(match[1].trim());
}

function collectEmbeddedRoots(html: string): unknown[] {
    const roots: unknown[] = [];
    const reactRoot = extractReactRootProps(html);
    if (reactRoot) roots.push(reactRoot);
    roots.push(...extractHypernovaPayloads(html));
    const nextData = extractNextData(html);
    if (nextData) roots.push(nextData);
    return roots;
}

function getNestedValue(root: unknown, path: string[]): unknown {
    let current: unknown = root;
    for (const key of path) {
        if (!current || typeof current !== 'object') return undefined;
        current = (current as Record<string, unknown>)[key];
    }
    return current;
}

/**
 * Flatten the search component list into business components.
 * Current Yelp markup wraps businesses in `searchResultSection` → `props.searchResults[]`;
 * older markup listed `{bizId, searchResultBusiness}` components directly.
 */
function flattenSearchComponents(list: unknown[]): SearchResultComponent[] {
    const out: SearchResultComponent[] = [];
    for (const raw of list) {
        if (!raw || typeof raw !== 'object') continue;
        const item = raw as Record<string, unknown>;

        // Direct business component (legacy shape).
        if (item.searchResultBusiness) {
            out.push(item as SearchResultComponent);
            continue;
        }

        // Section wrapper: props.searchResults[] holds the business components.
        const props = item.props as Record<string, unknown> | undefined;
        const searchResults = props?.searchResults;
        if (Array.isArray(searchResults)) {
            for (const sr of searchResults) {
                if (sr && typeof sr === 'object' && (sr as Record<string, unknown>).searchResultBusiness) {
                    out.push(sr as SearchResultComponent);
                }
            }
        }
    }
    return out;
}

function extractSearchComponents(root: unknown): SearchResultComponent[] {
    const paths = [
        ['legacyProps', 'searchAppProps', 'searchPageProps', 'mainContentComponentsListProps'],
        ['props', 'legacyProps', 'searchAppProps', 'searchPageProps', 'mainContentComponentsListProps'],
        ['pageProps', 'legacyProps', 'searchAppProps', 'searchPageProps', 'mainContentComponentsListProps'],
    ];

    for (const path of paths) {
        const value = getNestedValue(root, path);
        if (Array.isArray(value) && value.length) {
            const flattened = flattenSearchComponents(value);
            if (flattened.length) return flattened;
        }
    }

    return [];
}

function resolveBusinessUrl(
    businessUrl: string | undefined,
    alias: string,
    baseUrl: string,
): string {
    const raw = (businessUrl ?? '').trim();
    if (raw.includes('/adredir')) {
        const redirectMatch = raw.match(/redirect_url=([^&]+)/i);
        if (redirectMatch?.[1]) {
            const decoded = decodeURIComponent(redirectMatch[1]);
            if (decoded.startsWith('http')) {
                return decoded.split('?')[0] ?? decoded;
            }
            if (decoded.includes('/biz/')) {
                const path = decoded.startsWith('/') ? decoded : `/${decoded}`;
                return `${baseUrl}${path.split('?')[0]}`;
            }
        }
    }

    if (raw.startsWith('http')) return raw.split('?')[0] ?? raw;
    if (raw.startsWith('/')) return `${baseUrl}${raw.split('?')[0]}`;
    if (alias) return `${baseUrl}/biz/${alias}`;
    return '';
}

function parsePriceRange(value: unknown): string | null {
    if (typeof value === 'string' && value.trim()) return value.trim();
    if (typeof value === 'number' && value >= 1 && value <= 4) {
        return '$'.repeat(value);
    }
    return null;
}

function parseDistanceMiles(value: unknown): number | null {
    if (typeof value === 'number' && Number.isFinite(value)) return Math.round(value * 100) / 100;
    if (typeof value !== 'string') return null;

    const milesMatch = value.match(/([\d.]+)\s*mi/i);
    if (milesMatch?.[1]) {
        const miles = parseFloat(milesMatch[1]);
        return Number.isFinite(miles) ? Math.round(miles * 100) / 100 : null;
    }

    const kmMatch = value.match(/([\d.]+)\s*km/i);
    if (kmMatch?.[1]) {
        const km = parseFloat(kmMatch[1]);
        return Number.isFinite(km) ? Math.round(km * 0.621371 * 100) / 100 : null;
    }

    return null;
}

function parseCategories(raw: unknown): string[] {
    if (!Array.isArray(raw)) return [];
    return raw
        .map((item) => {
            if (typeof item === 'string') return decodeHtmlEntities(item.trim());
            if (item && typeof item === 'object' && 'title' in item) {
                return decodeHtmlEntities(String((item as { title?: string }).title ?? '').trim());
            }
            return '';
        })
        .filter(Boolean);
}

function parseAddressFromSrb(srb: Record<string, unknown>): PartialBusinessProfile['address'] {
    const formatted =
        typeof srb.formattedAddress === 'string'
            ? decodeHtmlEntities(srb.formattedAddress.trim())
            : null;
    if (formatted) {
        return { street: null, city: null, state: null, zip: null, country: null, formatted };
    }

    const location = srb.location;
    if (location && typeof location === 'object') {
        const loc = location as Record<string, unknown>;
        const address = (loc.address ?? loc) as Record<string, unknown>;
        const street = typeof address.address1 === 'string' ? address.address1.trim() : null;
        const city = typeof address.city === 'string' ? address.city.trim() : null;
        const state = typeof address.state === 'string' ? address.state.trim() : null;
        const zip = typeof address.postalCode === 'string' ? address.postalCode.trim() : null;
        const country = typeof address.country === 'string' ? address.country.trim() : null;
        const parts = [street, city, state, zip, country].filter(Boolean);
        return {
            street,
            city,
            state,
            zip,
            country,
            formatted: parts.length ? parts.join(', ') : null,
        };
    }

    return null;
}

function parseImageUrl(srb: Record<string, unknown>): string | null {
    const candidates = [
        srb.photoUrl,
        srb.bizPhotoUrl,
        srb.businessPhotoUrl,
        (srb.mediaProps as Record<string, unknown> | undefined)?.photoUrl,
        (srb.primaryPhoto as Record<string, unknown> | undefined)?.photoUrl,
    ];
    for (const candidate of candidates) {
        if (typeof candidate === 'string' && candidate.trim()) return candidate.trim();
    }
    return null;
}

function parseSnippet(srb: Record<string, unknown>): string | null {
    const candidates = [
        srb.snippetText,
        srb.reviewSnippet,
        (srb.searchResultLayout as Record<string, unknown> | undefined)?.snippetText,
        (srb.highlightedReview as Record<string, unknown> | undefined)?.text,
    ];
    for (const candidate of candidates) {
        if (typeof candidate === 'string' && candidate.trim()) {
            return decodeHtmlEntities(candidate.replace(/\s+/g, ' ').trim());
        }
    }
    return null;
}

function parseHoursSummary(srb: Record<string, unknown>): string | null {
    const candidates = [
        srb.openHoursText,
        srb.hoursStatusText,
        (srb.searchResultLayout as Record<string, unknown> | undefined)?.openHoursText,
    ];
    for (const candidate of candidates) {
        if (typeof candidate === 'string' && candidate.trim()) {
            return decodeHtmlEntities(candidate.trim());
        }
    }
    return null;
}

function parseWebsite(srb: Record<string, unknown>): string | null {
    const website = srb.website;
    if (typeof website === 'string' && website.trim()) return website.trim();
    if (website && typeof website === 'object' && 'href' in website) {
        const href = String((website as { href?: string }).href ?? '').trim();
        return href || null;
    }
    return null;
}

function componentToBusiness(
    comp: SearchResultComponent,
    page: number,
    position: number,
    baseUrl: string,
): ParsedSearchBusiness | null {
    const srb = comp.searchResultBusiness;
    if (!srb) return null;

    const alias = typeof srb.alias === 'string' ? srb.alias.trim() : '';
    const businessUrl = typeof srb.businessUrl === 'string' ? srb.businessUrl : '';
    const url = resolveBusinessUrl(businessUrl, alias, baseUrl);
    if (!url) return null;

    const name = typeof srb.name === 'string' ? decodeHtmlEntities(srb.name.trim()) : '';
    if (!name) return null;

    const encBizId =
        (typeof comp.bizId === 'string' ? comp.bizId.trim() : null) ||
        (typeof srb.encid === 'string' ? srb.encid.trim() : null) ||
        null;
    const bizId = alias || parseBizIdFromUrl(url);
    const neighborhoods = Array.isArray(srb.neighborhoods)
        ? srb.neighborhoods.map((n) => decodeHtmlEntities(String(n).trim())).filter(Boolean)
        : [];
    const address = parseAddressFromSrb(srb);
    const distanceRaw =
        srb.formattedDistance ??
        srb.distance ??
        (srb.searchResultLayout as Record<string, unknown> | undefined)?.distance;

    return {
        name,
        bizId,
        encBizId,
        url,
        yelpProfileUrl: url,
        rating: typeof srb.rating === 'number' ? srb.rating : parseRating(String(srb.rating ?? '')),
        reviewCount:
            typeof srb.reviewCount === 'number'
                ? srb.reviewCount
                : parseReviewCount(String(srb.reviewCount ?? '')),
        priceRange: parsePriceRange(srb.priceRange),
        categories: parseCategories(srb.categories),
        address,
        neighborhood: neighborhoods[0] ?? address?.city ?? null,
        city: address?.city ?? null,
        state: address?.state ?? null,
        zip: address?.zip ?? null,
        phone: parsePhone(typeof srb.phone === 'string' ? srb.phone : null),
        website: parseWebsite(srb),
        imageUrl: parseImageUrl(srb),
        isClaimed: typeof srb.isClaimed === 'boolean' ? srb.isClaimed : null,
        isClosed: typeof srb.isClosed === 'boolean' ? srb.isClosed : null,
        position,
        page,
        isAd: Boolean(comp.isAd ?? srb.isAd),
        snippet: parseSnippet(srb),
        distanceMiles: parseDistanceMiles(distanceRaw),
        hoursSummary: parseHoursSummary(srb),
    };
}

function parseFromEmbeddedJson(
    html: string,
    page: number,
    startPosition: number,
    baseUrl: string,
): ParsedSearchBusiness[] {
    const results: ParsedSearchBusiness[] = [];
    const seen = new Set<string>();
    let index = 0;

    for (const root of collectEmbeddedRoots(html)) {
        for (const comp of extractSearchComponents(root)) {
            const position = startPosition + index + 1;
            const parsed = componentToBusiness(comp, page, position, baseUrl);
            if (!parsed?.url) continue;

            const dedupeKey = parsed.encBizId ?? parsed.bizId ?? parsed.url;
            if (seen.has(dedupeKey)) continue;
            seen.add(dedupeKey);

            results.push(parsed);
            index += 1;
        }
    }

    return results;
}

function parseCheerioFallback(
    html: string,
    page: number,
    startPosition: number,
    baseUrl: string,
): ParsedSearchBusiness[] {
    const $ = load(html);
    const results: ParsedSearchBusiness[] = [];
    const seen = new Set<string>();

    const cardSelectors = [
        '[data-testid="serp-ia-card"]',
        'div[class*="container__"][class*="businessName"]',
        '.search-result',
        'li[class*="border-color"]',
    ];

    let cards = cardSelectors
        .map((selector) => $(selector))
        .find((found) => found.length > 0);

    if (!cards?.length) {
        $('a[href*="/biz/"]').each((_i, el) => {
            const link = $(el);
            const href = link.attr('href') ?? '';
            if (!href.includes('/biz/') || href.includes('/adredir')) return;

            const url = resolveBusinessUrl(href, parseBizIdFromUrl(href) ?? '', baseUrl);
            if (!url || seen.has(url)) return;
            seen.add(url);

            const container = link.closest('div').parent();
            const name =
                link.text().trim() ||
                container.find('a[href*="/biz/"]').first().text().trim() ||
                container.find('h3, h4').first().text().trim();
            if (!name) return;

            const ratingLabel =
                container.find('[aria-label*="star rating"]').first().attr('aria-label') ??
                container.find('[aria-label*="rating"]').first().attr('aria-label') ??
                '';
            const reviewText = container.find('[aria-label*="review"]').first().attr('aria-label') ?? '';
            const img = container.find('img[src*="bphoto"], img[src*="yelpcdn"]').first().attr('src');

            results.push({
                name: decodeHtmlEntities(name),
                bizId: parseBizIdFromUrl(url),
                encBizId: null,
                url,
                yelpProfileUrl: url,
                rating: parseRating(ratingLabel),
                reviewCount: parseReviewCount(reviewText),
                priceRange: null,
                categories: [],
                address: null,
                neighborhood: null,
                phone: null,
                imageUrl: img ?? null,
                isClaimed: null,
                position: startPosition + results.length + 1,
                page,
                isAd: /sponsored|ad badge/i.test(container.text()),
                snippet: null,
                distanceMiles: parseDistanceMiles(container.text()),
                hoursSummary: null,
            });
        });
        return results;
    }

    cards.each((index, el) => {
        const card = $(el);
        const link = card.find('a[href*="/biz/"]').first();
        const href = link.attr('href') ?? '';
        if (!href) return;

        const url = resolveBusinessUrl(href, parseBizIdFromUrl(href) ?? '', baseUrl);
        if (!url || seen.has(url)) return;
        seen.add(url);

        const name =
            link.find('span').first().text().trim() ||
            link.text().trim() ||
            card.find('h3, h4, [class*="businessName"]').first().text().trim();
        if (!name) return;

        const cardText = card.text();
        const ratingLabel =
            card.find('[aria-label*="star rating"]').first().attr('aria-label') ??
            card.find('[aria-label*="rating"]').first().attr('aria-label') ??
            '';
        const reviewText = card.find('[aria-label*="review"]').first().attr('aria-label') ?? '';
        const categories = card
            .find('a[href*="find_desc="], a[href*="cflt="]')
            .map((_i, node) => decodeHtmlEntities($(node).text().trim()))
            .get()
            .filter(Boolean);
        const img = card.find('img[src*="bphoto"], img[src*="yelpcdn"]').first().attr('src');
        const phoneMatch = cardText.match(/(?:\+?1[-.\s]?)?(?:\(?\d{3}\)?[-.\s]?)\d{3}[-.\s]?\d{4}/);

        results.push({
            name: decodeHtmlEntities(name),
            bizId: parseBizIdFromUrl(url),
            encBizId: null,
            url,
            yelpProfileUrl: url,
            rating: parseRating(ratingLabel || cardText),
            reviewCount: parseReviewCount(reviewText || cardText),
            priceRange: cardText.match(/\${1,4}/)?.[0] ?? null,
            categories,
            address: null,
            neighborhood: null,
            phone: parsePhone(phoneMatch?.[0]),
            imageUrl: img ?? null,
            isClaimed: /claimed/i.test(cardText) ? true : null,
            position: startPosition + index + 1,
            page,
            isAd: /sponsored|ad badge|advertisement/i.test(cardText),
            snippet: null,
            distanceMiles: parseDistanceMiles(cardText),
            hoursSummary: cardText.match(/open until|closed|opens at/i)?.[0] ?? null,
        });
    });

    return results;
}

/**
 * Map business alias → encBizId from embedded react-root-props components.
 * Current Yelp SSR leaves organic `searchResultBusiness` null but still carries
 * `bizId` (encBizId) + `businessUrl` per result, so we can recover encBizId.
 */
function buildAliasEncMap(html: string): Map<string, string> {
    const map = new Map<string, string>();
    const consider = (raw: unknown): void => {
        if (!raw || typeof raw !== 'object') return;
        const record = raw as Record<string, unknown>;
        const encBizId = typeof record.bizId === 'string' ? record.bizId.trim() : '';
        if (!encBizId) return;
        const srb = record.searchResultBusiness as Record<string, unknown> | undefined;
        const businessUrl =
            (typeof record.businessUrl === 'string' ? record.businessUrl : '') ||
            (srb && typeof srb.businessUrl === 'string' ? (srb.businessUrl as string) : '');
        const aliasFromSrb = srb && typeof srb.alias === 'string' ? (srb.alias as string) : '';
        const alias = aliasFromSrb || aliasFromBusinessUrl(businessUrl);
        if (alias) map.set(alias.toLowerCase(), encBizId);
    };

    const paths = [
        ['legacyProps', 'searchAppProps', 'searchPageProps', 'mainContentComponentsListProps'],
        ['props', 'legacyProps', 'searchAppProps', 'searchPageProps', 'mainContentComponentsListProps'],
        ['pageProps', 'legacyProps', 'searchAppProps', 'searchPageProps', 'mainContentComponentsListProps'],
    ];

    for (const root of collectEmbeddedRoots(html)) {
        for (const path of paths) {
            const list = getNestedValue(root, path);
            if (!Array.isArray(list)) continue;
            for (const item of list) {
                if (!item || typeof item !== 'object') continue;
                const rec = item as Record<string, unknown>;
                if (rec.searchResultBusiness || typeof rec.bizId === 'string') consider(rec);
                const props = rec.props as Record<string, unknown> | undefined;
                if (Array.isArray(props?.searchResults)) {
                    for (const sr of props!.searchResults as unknown[]) consider(sr);
                }
            }
        }
    }
    return map;
}

function aliasFromBusinessUrl(businessUrl: string): string {
    if (!businessUrl) return '';
    const redirect = businessUrl.match(/redirect_url=([^&]+)/i);
    const target = redirect?.[1] ? decodeURIComponent(redirect[1]) : businessUrl;
    return target.match(/\/biz\/([^/?#]+)/i)?.[1] ?? '';
}

function parseRatingFromAriaLabel(label: string | undefined): number | null {
    if (!label) return null;
    // Handles "4.9 étoiles", "4,9 étoiles", "4.5 star rating", etc.
    const m = label.replace(',', '.').match(/(\d(?:\.\d)?)/);
    return m ? Number.parseFloat(m[1]) : null;
}

/**
 * Parse current-markup SERP result cards from the rendered DOM.
 * Names/ratings/review counts are server-rendered in HTML even when the JSON
 * leaves organic `searchResultBusiness` null.
 */
function parseSearchCardsFromDom(
    html: string,
    page: number,
    startPosition: number,
    baseUrl: string,
): ParsedSearchBusiness[] {
    const $ = load(html);
    const encMap = buildAliasEncMap(html);
    const results: ParsedSearchBusiness[] = [];
    const seen = new Set<string>();

    $('[data-traffic-crawl-id="SearchResultBizName"]').each((_i, el) => {
        const nameEl = $(el);
        const link = nameEl.find('a').first();
        const href = link.attr('href') ?? '';
        if (!href) return;

        const isAd = /\/adredir/i.test(href);
        const alias = aliasFromBusinessUrl(href) || parseBizIdFromUrl(href) || '';
        const url = resolveBusinessUrl(href, alias, baseUrl);
        if (!url) return;

        const dedupe = alias || url;
        if (seen.has(dedupe)) return;
        seen.add(dedupe);

        const name = decodeHtmlEntities(link.text().trim());
        if (!name) return;

        // Card root: nearest list item, else climb a few ancestors.
        let card = nameEl.closest('li');
        if (!card.length) card = nameEl.closest('div[data-testid="scrollable-photos-card"]').parent().parent();
        if (!card.length) card = nameEl.parent().parent().parent();

        const ratingLabel = card
            .find('[role="img"][aria-label]')
            .filter((_j, r) => /toile|star|estrella|stern|stelle/i.test($(r).attr('aria-label') ?? ''))
            .first()
            .attr('aria-label');
        const cardText = card.text().replace(/\s+/g, ' ');
        const reviewMatch = cardText.match(/\(([\d.,\s]+)\s*(?:reviews?|avis|Bewertungen|reseñas|recensioni)\)/i);

        const categories = card
            .find('a[href*="find_desc="] span, a[href*="cflt="] span')
            .map((_j, node) => decodeHtmlEntities($(node).text().trim()))
            .get()
            .filter(Boolean);

        const img = card.find('img[src*="bphoto"], img[src*="yelpcdn"]').first().attr('src');

        results.push({
            name,
            bizId: alias || parseBizIdFromUrl(url),
            encBizId: encMap.get((alias || '').toLowerCase()) ?? null,
            url,
            yelpProfileUrl: url,
            rating: parseRatingFromAriaLabel(ratingLabel),
            reviewCount: reviewMatch ? parseReviewCount(reviewMatch[1]) : null,
            priceRange: cardText.match(/\${1,4}/)?.[0] ?? null,
            categories: [...new Set(categories)],
            address: null,
            neighborhood: null,
            phone: null,
            imageUrl: img ?? null,
            isClaimed: null,
            position: startPosition + results.length + 1,
            page,
            isAd,
            snippet: null,
            distanceMiles: parseDistanceMiles(cardText),
            hoursSummary: null,
        });
    });

    return results;
}

/** Parse Yelp search SERP HTML into partial business profiles. */
export function parseBusinessSearchResults(
    html: string,
    _query: string,
    options: SearchParseOptions = {},
): ParsedSearchBusiness[] {
    const page = options.page ?? 1;
    const startPosition = options.startPosition ?? 0;
    const baseUrl = resolveLocale(options.locale).baseUrl;

    // JSON path: fully-embedded results (e.g. ads) with rich fields.
    const fromJson = parseFromEmbeddedJson(html, page, startPosition, baseUrl);

    // DOM path: current markup renders all cards (incl. organic) in HTML.
    const fromDom = parseSearchCardsFromDom(html, page, startPosition, baseUrl);

    if (fromJson.length && fromDom.length) {
        // Merge: JSON is richer where present; DOM covers organic. Key by alias/url.
        const byKey = new Map<string, ParsedSearchBusiness>();
        for (const item of fromDom) byKey.set(item.bizId ?? item.url ?? '', item);
        for (const item of fromJson) {
            const key = item.bizId ?? item.url ?? '';
            const existing = byKey.get(key);
            byKey.set(key, existing ? { ...existing, ...pruneNulls(item) } : item);
        }
        const merged = [...byKey.values()].sort((a, b) => a.position - b.position);
        merged.forEach((item, index) => {
            item.position = startPosition + index + 1;
        });
        return merged;
    }

    if (fromDom.length) return fromDom;
    if (fromJson.length) return fromJson;

    return parseCheerioFallback(html, page, startPosition, baseUrl);
}

/** Drop null/empty values so a merge only overrides with real data. */
function pruneNulls(obj: ParsedSearchBusiness): Partial<ParsedSearchBusiness> {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) {
        if (v === null || v === undefined) continue;
        if (Array.isArray(v) && v.length === 0) continue;
        out[k] = v;
    }
    return out as Partial<ParsedSearchBusiness>;
}

/** Whether the SERP HTML indicates another results page exists. */
export function hasNextSearchPage(html: string, currentPage: number): boolean {
    const nextOffset = currentPage * 10;
    if (new RegExp(`[?&]start=${nextOffset}(?:&|$)`).test(html)) return true;
    if (/aria-label=["']Next["']/i.test(html)) return true;
    if (/class=["'][^"']*next[^"']*["']/i.test(html) && /pagination/i.test(html)) return true;

    const results = parseBusinessSearchResults(html, '', { page: currentPage, startPosition: 0 });
    return results.length >= 10;
}

/** Append pagination offset to a direct Yelp search URL. */
export function appendSearchPageToUrl(url: string, page: number): string {
    if (page <= 1) return url;
    try {
        const parsed = new URL(url);
        parsed.searchParams.set('start', String((page - 1) * 10));
        return parsed.toString();
    } catch {
        const separator = url.includes('?') ? '&' : '?';
        return `${url}${separator}start=${(page - 1) * 10}`;
    }
}

function extractJsonLdBlocks(html: string): unknown[] {
    const blocks: unknown[] = [];
    const regex = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
    for (const match of html.matchAll(regex)) {
        const parsed = safeJsonParse(match[1]?.trim() ?? '');
        if (parsed) blocks.push(parsed);
    }
    return blocks;
}

function flattenJsonLd(node: unknown, out: Record<string, unknown>[]): void {
    if (!node) return;
    if (Array.isArray(node)) {
        for (const item of node) flattenJsonLd(item, out);
        return;
    }
    if (typeof node !== 'object') return;
    out.push(node as Record<string, unknown>);
    const graph = (node as Record<string, unknown>)['@graph'];
    if (graph) flattenJsonLd(graph, out);
}

/** Lightweight contact extraction from a business detail page HTML. */
export function extractContactFromBizHtml(html: string): PartialBusinessProfile {
    const partial: PartialBusinessProfile = {
        encBizId: parseEncBizId(html),
    };

    const ldNodes: Record<string, unknown>[] = [];
    for (const block of extractJsonLdBlocks(html)) {
        flattenJsonLd(block, ldNodes);
    }

    for (const node of ldNodes) {
        const type = node['@type'];
        const types = Array.isArray(type) ? type : [type];
        if (!types.some((t) => typeof t === 'string' && /localbusiness|restaurant|store|organization/i.test(t))) {
            continue;
        }

        if (typeof node.name === 'string' && !partial.name) {
            partial.name = decodeHtmlEntities(node.name.trim());
        }
        if (typeof node.telephone === 'string') {
            partial.phone = parsePhone(node.telephone) ?? partial.phone ?? null;
        }
        if (typeof node.url === 'string' && !node.url.includes('yelp.com')) {
            partial.website = node.url.trim();
        }

        const address = node.address;
        if (address && typeof address === 'object') {
            const addr = address as Record<string, unknown>;
            partial.address = {
                street: typeof addr.streetAddress === 'string' ? addr.streetAddress.trim() : null,
                city: typeof addr.addressLocality === 'string' ? addr.addressLocality.trim() : null,
                state: typeof addr.addressRegion === 'string' ? addr.addressRegion.trim() : null,
                zip: typeof addr.postalCode === 'string' ? addr.postalCode.trim() : null,
                country: typeof addr.addressCountry === 'string' ? addr.addressCountry.trim() : null,
                formatted: null,
            };
        }
    }

    if (!partial.website) {
        const websiteMatch = html.match(/"bizWebsiteUrl"\s*:\s*"([^"]+)"/i);
        if (websiteMatch?.[1]) {
            partial.website = decodeHtmlEntities(websiteMatch[1].replace(/\\u002F/g, '/'));
        }
    }

    if (!partial.phone) {
        const phoneMatch = html.match(/"formattedPhone"\s*:\s*"([^"]+)"/i);
        if (phoneMatch?.[1]) {
            partial.phone = parsePhone(decodeHtmlEntities(phoneMatch[1]));
        }
    }

    return partial;
}
