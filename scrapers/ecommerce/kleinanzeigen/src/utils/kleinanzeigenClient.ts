/**
 * Kleinanzeigen collection core — lightweight catalog extraction with a
 * warmed, reusable session, cookie handling, and layered fallbacks.
 * Never logs raw errors: callers present sanitized, user-facing messages only.
 */

import { ProxyAgent, fetch as undiciFetch } from 'undici';
import * as cheerio from 'cheerio';
import type { AnyNode } from 'domhandler';

const BASE = 'https://www.kleinanzeigen.de';
const IMAGE_HOST = 'img.kleinanzeigen.de';

/** Desktop browser identities, picked per request. */
const BROWSERS = [
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_4) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.3 Safari/605.1.15',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:125.0) Gecko/20100101 Firefox/125.0',
];

interface ClientOptions {
    getProxyUrl: () => Promise<string | undefined>;
    log: (message: string) => void;
}

export interface FetchResult {
    ok: boolean;
    status: number;
    body: string;
}

export interface CatalogResult {
    cards: CatalogCard[];
    moreAvailable: boolean;
    nextPage: number | null;
    totalCount: number | null;
}

/** Normalized card shape produced by every collection layer. */
export interface CatalogCard {
    adId: string | null;
    href: string | null;
    title: string | null;
    description: string | null;
    imageUrl: string | null;
    imageCount: number | null;
    priceText: string | null;
    price: number | null;
    priceNegotiable: boolean;
    oldPrice: number | null;
    location: string | null;
    postedText: string | null;
    tags: string[];
    isSold: boolean;
    isWanted: boolean;
}

/* ── Text helpers (shared by all layers) ─────────────────────────────────── */

/** Parse a German-formatted price string like "1.234,56 €" or "130 € VB". */
export function parseGermanPrice(text: string | null | undefined): number | null {
    if (!text) return null;
    const m = text.match(/(\d{1,3}(?:[.\s]\d{3})*|\.?\d+)(?:,(\d{1,2}))?/);
    if (!m) return null;
    const whole = (m[1] ?? '').replace(/[.\s]/g, '');
    const frac = m[2] ?? '0';
    const n = Number.parseFloat(`${whole}.${frac}`);
    return Number.isFinite(n) ? n : null;
}

function textAfterIsoDate(text: string): string | null {
    const m = text.match(/Aktiv seit\s+(\d{2}\.\d{2}\.\d{4})/);
    return m ? m[1] : null;
}

/* ── Response cookie parsing ─────────────────────────────────────────────── */

function parseSetCookies(raw: string[]): Record<string, string> {
    const out: Record<string, string> = {};
    for (const cookie of raw) {
        const first = cookie.split(';')[0]?.trim() ?? '';
        const eq = first.indexOf('=');
        if (eq > 0) {
            out[first.slice(0, eq)] = first.slice(eq + 1);
        }
    }
    return out;
}

/* ── Generic embedded-JSON extraction (string-aware brace matching) ─────── */

/**
 * Extract a JSON object that follows a marker in the page source.
 * String-aware, so braces inside JSON strings do not break the scan.
 */
export function extractJsonAfterMarker(body: string, marker: string): Record<string, unknown> | null {
    const idx = body.indexOf(marker);
    if (idx < 0) return null;
    const start = body.indexOf('{', idx + marker.length);
    if (start < 0) return null;
    let depth = 0;
    let end = -1;
    let inStr = false;
    let esc = false;
    for (let i = start; i < body.length; i++) {
        const c = body[i];
        if (inStr) {
            if (esc) esc = false;
            else if (c === '\\') esc = true;
            else if (c === '"') inStr = false;
            continue;
        }
        if (c === '"') inStr = true;
        else if (c === '{') depth++;
        else if (c === '}') {
            depth--;
            if (depth === 0) { end = i + 1; break; }
        }
    }
    if (end <= start) return null;
    try {
        return JSON.parse(body.slice(start, end)) as Record<string, unknown>;
    } catch {
        return null;
    }
}

interface EmbeddedImage {
    title: string | null;
    description: string | null;
    contentUrl: string | null;
    representative: boolean;
}

/** Embedded per-image metadata used across search cards and detail galleries. */
function parseEmbeddedImages(body: string): EmbeddedImage[] {
    const out: EmbeddedImage[] = [];
    const re = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(body)) !== null) {
        try {
            const j = JSON.parse(m[1].trim()) as Record<string, unknown>;
            if (j['@type'] === 'ImageObject' && typeof j.contentUrl === 'string') {
                out.push({
                    title: typeof j.title === 'string' ? j.title : null,
                    description: typeof j.description === 'string' ? j.description : null,
                    contentUrl: j.contentUrl,
                    representative: j.representativeOfPage === true,
                });
            }
        } catch {
            /* skip malformed blocks */
        }
    }
    return out;
}

function bestImageSize(url: string): string {
    // Prefer the larger presentation variant of the same image asset
    return url.replace(/\?rule=\$_59\.(JPG|AUTO)/, '?rule=$_59.JPG');
}

function detectSearchCardSold($card: cheerio.Cheerio<AnyNode>): boolean {
    // Sold cards drop the price block and surface a label instead
    if ($card.find('.hud-badge-tag-sold, [data-testid="aditem-sold-tag"]').length > 0) return true;
    const txt = $card.text() ?? '';
    if (/nicht mehr verfügbar/.test(txt)) return true;
    const priceText = $card.find('.text-title3').first().text() ?? '';
    return priceText.trim() === '';
}

/** Wanted ads ("Gesucht") surface a "Gesuch" chip and a bare "VB" price element. */
function detectSearchCardWanted($card: cheerio.Cheerio<AnyNode>): boolean {
    const chips = $card.find('[data-dhl-promotion], .simpletag').text() ?? '';
    if (/\bGesuch(t|\b)/i.test(chips)) return true;
    const priceText = $card.find('p.text-title3').first().text().trim();
    return /^VB$/i.test(priceText);
}

/* ── Layer 1: catalog card extraction from the listing grid ─────────────── */

export function extractCardsFromHtml(body: string): CatalogCard[] {
    const $ = cheerio.load(body);
    const cards: CatalogCard[] = [];

    // Current (Astro) markup: article[data-adid] flex cards … and the legacy
    // aditem class still used on seller inventory pages. Same extraction.
    const articles = $('article[data-adid], article.aditem[data-adid]');
    articles.each(function (this: unknown, _i: number, el: AnyNode) {
        const $el = $(el);
        const adId = $el.attr('data-adid') || null;
        const href = $el.attr('data-href') || $el.find('a[href*="/s-anzeige/"]').first().attr('href') || null;

        const img = $el.find('img').first();
        // Prefer the card heading (clean title); alt text carries a location suffix.
        const title = $el.find('h2 a, h3 a').first().text().trim()
            || img.attr('alt')?.replace(/\s*Vorschau\s*$/i, '').trim()
            || null;

        const embedded = parseEmbeddedImages($el.html() ?? '');
        const rep = embedded.find((x) => x.representative) ?? embedded[0];
        const imageUrl = rep?.contentUrl
            ? bestImageSize(rep.contentUrl)
            : (img.attr('src') || null);

        const desc = embedded.find((x) => x.description)?.description
            ?? ($el.find('.aditem-main--middle--description, p.text-onSurfaceSubdued').first().text().trim() || null);

        // Price: prefer the strong price element; legacy class fallback
        const priceEl = $el.find('p.text-title3').first();
        const priceText = (priceEl.text() || $el.find('.aditem-main--middle--price-shipping--price').first().text() || '').trim();
        const price = parseGermanPrice(priceText);
        const priceNegotiable = /VB/i.test(priceText);

        // Old price — the card can carry a strikethrough original
        const cardText = $el.find('.flex.flex-col, .aditem-main--middle').first().text() ?? '';
        const oldPriceMatch = cardText.match(/(\d{1,3}(?:[.\s]\d{3})*,?\d*)\s*€[\s\S]{0,40}?(\d{1,3}(?:[.\s]\d{3})*,?\d*)\s*€/);

        // Location / posted time (two icon+text pairs at the card top)
        const metaSpans = $el.find('.text-onSurfaceNonessential span, .aditem-main--top--left, .aditem-main--top--right');
        const location = metaSpans.length > 0 ? metaSpans.first().text().trim() || null : null;
        const postedText = metaSpans.length > 1 ? metaSpans.last().text().trim() || null : null;

        // Image count badge on the thumbnail
        const counterText = $el.find('.galleryimage--counter').first().text().trim();
        const imageCount = counterText ? Number.parseInt(counterText, 10) || null : null;

        // Tag chips (size, shipping, Direkt kaufen, …)
        const tags = $el.find('[data-dhl-promotion], .simpletag')
            .map(function (this: unknown, _j: number, t: AnyNode) {
                return $(t).text().replace(/\s+/g, ' ').trim();
            })
            .get()
            .filter(Boolean);

        cards.push({
            adId,
            href: href ? new URL(href, BASE).toString() : null,
            title: title || null,
            description: desc ? desc.slice(0, 400) : null,
            imageUrl,
            imageCount,
            priceText: priceText || null,
            price,
            priceNegotiable,
            oldPrice: oldPriceMatch ? parseGermanPrice(oldPriceMatch[2]) : null,
            location,
            postedText,
            tags,
            isSold: detectSearchCardSold($el),
            isWanted: detectSearchCardWanted($el),
        });
    });

    return cards;
}

function extractNextPage(body: string): number | null {
    // Search pages: "/s-seite:N/<slug>/k0" links; inventory pages: pageNum=N links
    const m = body.match(/href="[^"]*\/s-seite:(\d+)\//)
        ?? body.match(/href="[^"]*[?&]pageNum=(\d+)[^"]*"[^>]*class="pagination-next"|class="pagination-next"[^>]*href="[^"]*[?&]pageNum=(\d+)/);
    if (m) return Number.parseInt(m[1] ?? m[2], 10) || null;
    // Fallback: highest consecutive page link
    const pages = [...body.matchAll(/[?&]pageNum=(\d+)/g)].map((x) => Number.parseInt(x[1], 10));
    return pages.length ? Math.max(...pages) : null;
}

function extractTotalCount(body: string): number | null {
    const m = body.match(/(\d{1,3}(?:[.\s]\d{3})*)\s*(?:Treffer|Ergebnisse|Anzeigen)/i);
    if (m) return Number.parseInt(m[1].replace(/[.\s]/g, ''), 10) || null;
    const m2 = body.match(/data-totalcount="(\d+)"/);
    return m2 ? Number.parseInt(m2[1], 10) || null : null;
}

/* ── Detail-page extraction ──────────────────────────────────────────────── */

export interface DetailData {
    adId: string | null;
    title: string | null;
    isSold: boolean;
    price: number | null;
    priceText: string | null;
    priceNegotiable: boolean;
    oldPrice: number | null;
    shippingCost: number | null;
    currency: string;
    locality: string | null;
    listedDateText: string | null;
    category: string | null;
    categoryPath: string[];
    brand: string | null;
    size: string | null;
    color: string | null;
    condition: string | null;
    details: Record<string, string>;
    description: string | null;
    imageUrls: string[];
    imageCount: number | null;
    sellerId: string | null;
    sellerName: string | null;
    sellerType: string | null;
    sellerMemberSince: string | null;
    sellerActiveAds: number | null;
    sellerBadges: string[];
    sellerVerified: boolean;
    buyNowEnabled: boolean | null;
    offerEnabled: boolean | null;
    viewCount: number | null;
}

function parseDetailPage(body: string, sourceUrl: string): DetailData | null {
    const $ = cheerio.load(body);
    const title = $('#viewad-title').first().text().trim() || null;
    if (!title) return null;

    const adId =
        $('#viewad-ad-id-box li:nth-child(2)').first().text().trim()
        || extractJsonAfterMarker(body, 'window.trxVipSection')?.adId?.toString()
        || (sourceUrl.match(/\/(\d{6,})-(?:\d+-\d+)?(?:[/?#]|$)/)?.[1] ?? null);

    const priceEl = $('#viewad-price').first().text().trim();
    const price = parseGermanPrice(priceEl);
    const priceNegotiable = /VB/i.test(priceEl);
    const oldPrice = parseGermanPrice($('.boxedarticle--old-price').first().text().trim());

    const shipMatch = $('.boxedarticle--details--shipping').first().text().match(/(\d+[,.\d]*)\s*€/);
    const shippingCost = shipMatch ? parseGermanPrice(shipMatch[1]) : null;

    const locality = $('#viewad-locality').first().text().trim() || null;
    const listedDateText = $('#viewad-extra-info span').first().text().trim()
        || textAfterIsoDate(body);

    // View counter (countdown element hydrated at runtime; may be empty)
    const viewCountRaw = $('#viewad-cntr-num').first().text().trim();
    const viewCount = viewCountRaw ? Number.parseInt(viewCountRaw.replace(/\D/g, ''), 10) || null : null;

    const category = $('meta[itemprop="category"]').attr('content')?.trim() || null;
    const categoryPath: string[] = [];
    $('#vap-brdcrmb span[itemprop="name"]').each(function (this: unknown, _i: number, el: AnyNode) {
        const t = $(el).text().trim();
        // Skip the city entry (first crumb); keep the category trail
        if (t && !/^Kleinanzeigen/i.test(t) && !categoryPath.includes(t)) categoryPath.push(t);
    });

    const details: Record<string, string> = {};
    $('#viewad-details .addetailslist--detail').each(function (this: unknown, _i: number, el: AnyNode) {
        const $li = $(el);
        // First text node is the label, the span value follows
        const label = ($li.contents().first().text() ?? '').trim();
        const value = $li.find('.addetailslist--detail--value').first().text().trim();
        if (label && value) details[label] = value;
    });

    const description = $('#viewad-description-text').first().text().trim() || null;

    // Gallery: embedded per-image metadata inside the gallery region only —
    // elsewhere in the page those blocks belong to related/similar ads.
    const gallery: string[] = [];
    const seen = new Set<string>();
    const galleryStart = body.indexOf('vip-image-gallery');
    const galleryEnd = body.indexOf('viewad-main-info');
    const galleryBody = galleryStart >= 0 && galleryEnd > galleryStart
        ? body.slice(galleryStart, galleryEnd)
        : body;
    const re = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(galleryBody)) !== null) {
        try {
            const j = JSON.parse(m[1].trim()) as Record<string, unknown>;
            if (j['@type'] === 'ImageObject' && typeof j.contentUrl === 'string' && !seen.has(j.contentUrl)) {
                seen.add(j.contentUrl);
                gallery.push(bestImageSize(j.contentUrl));
            }
        } catch {
            /* skip malformed blocks */
        }
    }
    if (!gallery.length) {
        $('img[src*="' + IMAGE_HOST + '"]').each(function (this: unknown, _i: number, el: AnyNode) {
            const src = $(el).attr('src');
            if (src && src.includes('/prod-ads/images/') && !seen.has(src)) {
                seen.add(src);
                gallery.push(bestImageSize(src));
            }
        });
    }
    const counterText = $('.galleryimage--counter').first().text().trim();
    const imageCount = counterText ? Number.parseInt(counterText, 10) || null : (gallery.length || null);

    // Seller block
    const sellerLink = $('a[href*="s-bestandsliste.html?userId="]').first().attr('href') ?? '';
    const sellerId = sellerLink.match(/userId=(\d+)/)?.[1] ?? null;
    const sellerName = $('.userprofile-vip a[href*="userId="]').first().text().trim() || null;
    const sellerType = $('.userprofile-vip-details-text').first().text().trim()
        .replace(/^Privater Nutzer$/i, 'Private seller')
        .replace(/^Gewerblicher Anbieter$/i, 'Commercial seller')
        .replace(/^Privater Anbieter$/i, 'Private seller') || null;
    const sellerMemberSince = textAfterIsoDate(body);
    const activeAdsText = $('a#poster-other-ads-link').first().text();
    const activeAdsMatch = activeAdsText.match(/(\d+)/);
    const sellerActiveAds = activeAdsMatch ? Number.parseInt(activeAdsMatch[1], 10) : null;
    const sellerBadges = $('.profile-userbadges .userbadge-tag')
        .map(function (this: unknown, _i: number, el: AnyNode) {
            return $(el).text().replace(/\s+/g, ' ').trim();
        })
        .get()
        .filter(Boolean);

    const trx = extractJsonAfterMarker(body, 'window.trxVipSection');

    const isSold = /verkauft/i.test($('.boxedarticle--flex--container').first().text())
        && !priceEl;

    return {
        adId,
        title,
        isSold,
        price,
        priceText: priceEl || null,
        priceNegotiable,
        oldPrice,
        shippingCost,
        currency: 'EUR',
        locality,
        listedDateText,
        category,
        categoryPath,
        brand: details['Marke'] ?? null,
        size: details['Größe'] ?? null,
        color: details['Farbe'] ?? null,
        condition: details['Zustand'] ?? null,
        details,
        description,
        imageUrls: gallery,
        imageCount,
        sellerId,
        sellerName,
        sellerType,
        sellerMemberSince,
        sellerActiveAds,
        sellerBadges,
        sellerVerified: sellerBadges.some((b) => /TOP|Zufriedenheit/i.test(b)) || $('#viewad-super-user-badge').children().length > 0,
        buyNowEnabled: trx ? trx.isBuyNowEnabled === true : null,
        offerEnabled: trx ? trx.isOfferEnabled === true : null,
        viewCount,
    };
}

/* ── Seller inventory (closet) page parsing ──────────────────────────────── */

export interface SellerPageData {
    sellerName: string | null;
    sellerId: string | null;
    memberSince: string | null;
    activeAdsCount: number | null;
    badges: string[];
}

function parseSellerInventoryHeader(body: string): SellerPageData {
    const $ = cheerio.load(body);
    const sellerName = $('.userprofile--name').first().text().replace(/^[\s\S]*?Profil von/, '').trim() || null;
    const sellerId = $('#posterrads-userId').attr('value')
        ?? ($('section.userprofile').attr('data-followed-user') ?? null);
    const memberSince = textAfterIsoDate(body);
    // The inventory headline lists the seller's active ads count, e.g. "34 Anzeigen"
    const countMatch = $('.l-splitpage-navigation').first().text().match(/(\d+)\s*Anzeigen/)
        ?? body.match(/(\d+)\s*Anzeigen online/);
    const badges = $('.profile-userbadges .userbadge-tag')
        .map(function (this: unknown, _i: number, el: AnyNode) {
            return $(el).text().replace(/\s+/g, ' ').trim();
        })
        .get()
        .filter(Boolean);
    return {
        sellerName,
        sellerId,
        memberSince,
        activeAdsCount: countMatch ? Number.parseInt(countMatch[1], 10) : null,
        badges,
    };
}

/* ── Client ──────────────────────────────────────────────────────────────── */

export class KleinanzeigenClient {
    private getProxyUrl: () => Promise<string | undefined>;
    private log: (message: string) => void;
    private cookies: Record<string, string> = {};
    private warmedUp = false;
    /** Cached per-proxy dispatchers so keep-alive connections are reused across requests. */
    private static dispatcherCache = new Map<string, ProxyAgent>();

    constructor(opts: ClientOptions) {
        this.getProxyUrl = opts.getProxyUrl;
        this.log = opts.log;
    }

    private pickBrowser(): string {
        return BROWSERS[Math.floor(Math.random() * BROWSERS.length)];
    }

    private buildHeaders(referer?: string): Record<string, string> {
        const headers: Record<string, string> = {
            'User-Agent': this.pickBrowser(),
            'Accept-Language': 'de-DE,de;q=0.9,en-US;q=0.8,en;q=0.7',
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
            'Accept-Encoding': 'gzip, deflate, br',
            'Connection': 'keep-alive',
            'Upgrade-Insecure-Requests': '1',
            'Sec-Fetch-Dest': 'document',
            'Sec-Fetch-Mode': 'navigate',
            'Sec-Fetch-Site': referer ? 'same-origin' : 'none',
            'Sec-Fetch-User': '?1',
            'Cache-Control': 'max-age=0',
            'sec-ch-ua': '"Chromium";v="124", "Google Chrome";v="124", "Not-A.Brand";v="99"',
            'sec-ch-ua-mobile': '?0',
            'sec-ch-ua-platform': '"Windows"',
        };
        if (referer) headers['Referer'] = referer;
        const cookieStr = Object.entries(this.cookies)
            .map(([k, v]) => `${k}=${v}`)
            .join('; ');
        if (cookieStr) headers['Cookie'] = cookieStr;
        return headers;
    }

    async fetchUrl(url: string, referer?: string): Promise<FetchResult> {
        let dispatcher: ProxyAgent | undefined;
        try {
            const proxyUrl = await this.getProxyUrl();
            if (proxyUrl) {
                let agent = KleinanzeigenClient.dispatcherCache.get(proxyUrl);
                if (!agent) {
                    agent = new ProxyAgent(proxyUrl);
                    KleinanzeigenClient.dispatcherCache.set(proxyUrl, agent);
                }
                dispatcher = agent;
            }
        } catch {
            dispatcher = undefined;
        }

        try {
            const resp = await undiciFetch(url, {
                headers: this.buildHeaders(referer),
                dispatcher,
                redirect: 'follow',
            } as Parameters<typeof undiciFetch>[1]);

            const setCookie = resp.headers.getSetCookie?.() ?? [];
            Object.assign(this.cookies, parseSetCookies(setCookie));

            const body = await resp.text();
            return { ok: resp.ok, status: resp.status, body };
        } catch {
            // Deliberately swallow the raw error (it can leak the target URL or
            // connection details). Callers see a clean failure via ok/status.
            return { ok: false, status: 0, body: '' };
        }
    }

    /** Warm up: establish a session (cookies) before collecting. */
    async warmUp(): Promise<void> {
        if (this.warmedUp) return;
        this.log('Establishing a fresh session…');
        const result = await this.fetchUrl(`${BASE}/`);
        if (result.ok) {
            this.log('Session ready');
            this.warmedUp = true;
        } else {
            this.log('Session warm-up was inconclusive — proceeding anyway');
        }
    }

    /**
     * Collect a catalog page (search results, seller inventory, category
     * browse). Returns parsed cards plus pagination info.
     */
    async fetchCatalog(url: string, referer: string = BASE): Promise<CatalogResult> {
        const result = await this.fetchUrl(url, referer);
        if (!result.ok || !result.body) return { cards: [], moreAvailable: false, nextPage: null, totalCount: null };
        const cards = extractCardsFromHtml(result.body);
        const nextPage = extractNextPage(result.body);
        return {
            cards,
            moreAvailable: nextPage != null && nextPage > 1,
            nextPage,
            totalCount: extractTotalCount(result.body),
        };
    }

    /** Fetch one listing detail page. */
    async fetchListingDetail(url: string): Promise<DetailData | null> {
        const result = await this.fetchUrl(url, BASE);
        if (!result.ok || !result.body) return null;
        return parseDetailPage(result.body, url);
    }

    /** Fetch the seller inventory (closet) page — cards + seller header. */
    async fetchSellerInventory(
        userIdOrUrl: string,
        options: { pageNum?: number } = {},
    ): Promise<{ cards: CatalogCard[]; seller: SellerPageData | null; nextPage: number | null; totalCount: number | null }> {
        let url: string;
        if (/^https?:\/\//i.test(userIdOrUrl)) {
            const u = new URL(userIdOrUrl);
            if (options.pageNum) u.searchParams.set('pageNum', String(options.pageNum));
            url = u.toString();
        } else {
            const params = new URLSearchParams({ userId: userIdOrUrl });
            if (options.pageNum) params.set('pageNum', String(options.pageNum));
            url = `${BASE}/s-bestandsliste.html?${params.toString()}`;
        }
        const result = await this.fetchUrl(url, BASE);
        if (!result.ok || !result.body) return { cards: [], seller: null, nextPage: null, totalCount: null };
        return {
            cards: extractCardsFromHtml(result.body),
            seller: parseSellerInventoryHeader(result.body),
            nextPage: extractNextPage(result.body),
            totalCount: extractTotalCount(result.body),
        };
    }

    /** Optional seller reputation summary (best-effort enrichment). */
    async fetchSellerReputation(sellerId: string): Promise<{ averageRating: number | null; reviewCount: number | null } | null> {
        const result = await this.fetchUrl(
            `https://gateway.kleinanzeigen.de/user-reputation-service/public/users/${encodeURIComponent(sellerId)}/reputation-summary`,
            BASE,
        );
        if (!result.ok || !result.body) return null;
        try {
            const j = JSON.parse(result.body) as {
                total?: { averageRating?: number; ratingReviewCount?: number };
            };
            return {
                averageRating: typeof j.total?.averageRating === 'number' ? j.total.averageRating : null,
                reviewCount: typeof j.total?.ratingReviewCount === 'number' ? j.total.ratingReviewCount : null,
            };
        } catch {
            return null;
        }
    }
}
