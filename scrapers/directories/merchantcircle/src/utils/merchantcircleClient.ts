/**
 * MerchantCircle collection core — lightweight directory extraction with
 * session reuse, cookie handling, and bounded retries. Never logs raw
 * errors: callers present sanitized, user-facing messages only.
 */

import { ProxyAgent, fetch as undiciFetch } from 'undici';
import * as cheerio from 'cheerio';
import type { BusinessCard, BusinessProfile, ReviewItem } from './mapping.js';
import { parseNumber, s } from './mapping.js';
import { extractEmailsFromHtml, normalizeWebsiteUrl } from './email.js';

const BASE = 'https://www.merchantcircle.com';

const BROWSERS = [
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_4) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.3 Safari/605.1.15',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:125.0) Gecko/20100101 Firefox/125.0',
];

interface MerchantCircleClientOptions {
    getProxyUrl: () => Promise<string | undefined>;
    log: (message: string) => void;
}

export interface SearchPageResult {
    cards: BusinessCard[];
    moreAvailable: boolean;
    totalPages?: number;
}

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

function cleanUrl(href: string | undefined): string | null {
    if (!href) return null;
    const cut = href.split('#')[0].split('?')[0];
    if (!cut) return null;
    if (cut.startsWith('http')) return cut;
    if (cut.startsWith('/')) return `${BASE}${cut}`;
    return null;
}

function businessIdFromUrl(url: string): string | null {
    const m = url.match(/\/business\/([^/?#]+)/);
    if (m) return m[1];
    const slug = url.split('/').filter(Boolean).pop() ?? '';
    return slug || null;
}

function parseAddressParts(full: string | null): { street: string | null; city: string | null; region: string | null; postal: string | null } {
    if (!full) return { street: null, city: null, region: null, postal: null };
    // Typical: "906 Alfred Drive, Brooklyn, NY, 11201"
    const parts = full.split(',').map((p) => p.trim()).filter(Boolean);
    if (parts.length >= 3) {
        const postal = parts[parts.length - 1].match(/^\d{5}/) ? parts[parts.length - 1] : null;
        const region = parts[parts.length - (postal ? 2 : 1)] ?? null;
        const city = parts[parts.length - (postal ? 3 : 2)] ?? null;
        const street = parts.slice(0, parts.length - (postal ? 3 : 2)).join(', ') || null;
        return {
            street,
            city,
            region: region && region.length <= 3 ? region : region,
            postal,
        };
    }
    return { street: null, city: null, region: null, postal: null };
}

export function parseSearchCards(html: string): BusinessCard[] {
    const $ = cheerio.load(html);
    const cards: BusinessCard[] = [];
    $('.company-item').each((_, el) => {
        const root = $(el);
        const titleLink = root.find('.company-item-title a').first();
        const name = s(titleLink.text()) ?? s(root.find('.company-item-title').first().text());
        const url = cleanUrl(titleLink.attr('href'));
        if (!url || !name) return;
        const telLink = root.find('a[href^="tel:"]').first();
        const telHref = s(telLink.attr('href')?.replace(/^tel:/, ''))?.replace(/\s+/g, ' ') ?? null;
        const telText = s(telLink.text())?.replace(/\s+/g, ' ') ?? null;
        // Prefer the dialable href; some cards render a "Contact" label as the link text.
        const phone = telHref && /[0-9]/.test(telHref)
            ? telHref
            : telText && /\d{3}.*\d{4}/.test(telText) ? telText : telHref ?? telText;
        const addrRaw = s(root.find('.company-item-address a, .company-item-address').first().text());
        const parts = parseAddressParts(addrRaw);
        const lat = parseNumber(root.find('.latitude').first().attr('title') ?? root.find('.latitude').first().text());
        const lng = parseNumber(root.find('.longitude').first().attr('title') ?? root.find('.longitude').first().text());
        const logo = root.find('img').first().attr('src') ?? null;
        cards.push({
            business_id: businessIdFromUrl(url),
            business_url: url,
            business_name: name,
            phone,
            street_address: parts.street,
            city: parts.city,
            region: parts.region,
            postal_code: parts.postal,
            full_address: addrRaw,
            latitude: lat,
            longitude: lng,
            logo_url: logo && logo.startsWith('http') ? logo : null,
        });
    });
    return cards;
}

export function parseBusinessProfile(html: string, url: string): BusinessProfile | null {
    const $ = cheerio.load(html);
    const title = s($('title').first().text());
    const metaContent = (property: string): string | null =>
        s($(`meta[property="${property}"]`).first().attr('content'));
    // Business name: listing heading first, then social meta, then title prefix
    const h1Name = s($('h1.business-info-title').first().text()) ?? s($('h1').first().text());
    const ogName = metaContent('og:title');
    let name = h1Name ?? ogName;
    if (!name && title) {
        name = title.split(' in ').slice(0, -1).join(' in ') || title.split('|')[0]?.trim() || null;
        if (name?.startsWith('Map and Directions to ')) name = name.slice('Map and Directions to '.length);
    }
    if (!name) return null;

    const metaPhone = metaContent('business:contact_data:phone_number');
    const metaWebsite = metaContent('business:contact_data:website');
    const infoPhone = s($('[itemprop="telephone"]').first().text());
    const infoWebsite = s($('.bi-list-item a[href^="http"]').first().attr('href'));
    const phoneHref = $('a[href^="tel:"]').first();
    const phoneFromHref = s(phoneHref.attr('href')?.replace(/^tel:/, ''))?.replace(/\s+/g, ' ') ?? null;
    const phoneFromText = s(phoneHref.text())?.replace(/\s+/g, ' ') ?? null;
    const fallbackWebsite = (() => {
        // Outbound website link near contact block
        const candidates = $('a[href^="http"]').toArray()
            .map((a) => $(a).attr('href') ?? '')
            .filter((h) => h && !h.includes('merchantcircle.com') && !h.includes('facebook.com') && !h.includes('google.com') && !h.includes('yext.com'));
        return candidates[0] ?? null;
    })();
    const website = metaWebsite ?? infoWebsite ?? s($('a[href*="website"], a.track-website, a.biz-website').first().attr('href')) ?? fallbackWebsite;
    const emailHref = $('a[href^="mailto:"]').first().attr('href');
    const rawEmail = emailHref ? emailHref.replace('mailto:', '').split('?')[0].trim() : null;
    const siteEmail = rawEmail && !/merchantcircle\.com$/i.test(rawEmail) ? rawEmail : null;

    const phone = metaPhone ?? infoPhone ?? (() => {
        const href = phoneFromHref && /[0-9]/.test(phoneFromHref) ? phoneFromHref : null;
        const text = phoneFromText && /\d{3}.*\d{4}/.test(phoneFromText) ? phoneFromText : null;
        return href ?? text ?? phoneFromHref ?? phoneFromText;
    })();
    const email = siteEmail;

    const metaLocality = metaContent('business:contact_data:locality');
    const metaPostal = metaContent('business:contact_data:postal_code');
    const metaRegion = metaContent('business:contact_data:region');
    const addrText = s($('[itemprop="address"]').first().text()) ?? s($('.adr, .address, .biz-address').first().text());
    const street = s($('[itemprop="street-address"]').first().text());
    const city = s($('[itemprop="locality"]').first().text()) ?? metaLocality;
    const region = s($('[itemprop="region"]').first().text()) ?? metaRegion ?? s(title?.match(/in\s+[A-Za-z .'-]+,\s*([A-Z]{2})/)?.[1]);
    const postal = s($('[itemprop="postal-code"]').first().text()) ?? metaPostal;
    const lat = parseNumber(metaContent('place:location:latitude')
        ?? $('[itemprop="latitude"]').first().attr('title') ?? $('[itemprop="latitude"]').first().text());
    const lng = parseNumber(metaContent('place:location:longitude')
        ?? $('[itemprop="longitude"]').first().attr('title') ?? $('[itemprop="longitude"]').first().text());

    const categories = $('a[href*="/directory/"], .categories a, .biz-categories a').toArray()
        .map((a) => s($(a).text()))
        .filter((c): c is string => !!c)
        .slice(0, 10);

    const about = s($('.about, .biz-description, .business-description, [itemprop="description"]').first().text())?.slice(0, 2000) ?? null;

    const hours: Record<string, string> = {};
    $('.hours tr, .opening-hours tr, .biz-hours tr').each((_, tr) => {
        const cells = $(tr).find('td, th').toArray().map((c) => s($(c).text()));
        if (cells[0] && cells[1]) hours[cells[0]] = cells[1];
    });
    // Fallback: definition lists
    $('.hours dt').each((i, dt) => {
        const k = s($(dt).text());
        const v = s($(dt).next('dd').text());
        if (k && v) hours[k] = v;
        void i;
    });

    const rating = parseNumber(
        $('[itemprop="ratingValue"]').first().attr('content')
        ?? $('[itemprop="ratingValue"]').first().text()
        ?? $('.listing-reviews-rated').first().text()
        ?? null,
    );
    const reviewCount = parseNumber(
        $('[itemprop="reviewCount"]').first().attr('content')
        ?? $('[itemprop="reviewCount"]').first().text()
        ?? $('.listing-reviews-count').first().text()
        ?? null,
    );

    const images = $('img[src*="media.merchantcircle.com"]').toArray()
        .map((img) => $(img).attr('src') ?? '')
        .filter((u) => u.startsWith('http'))
        .slice(0, 12);
    const ogImage = metaContent('og:image');
    const logo = images[0] ?? (ogImage && !/noImgFb/i.test(ogImage) ? ogImage : null);

    const fullAddress = [street, city, region, postal].filter(Boolean).join(', ') || addrText;

    return {
        business_id: businessIdFromUrl(url),
        business_url: url.split('?')[0].split('#')[0],
        business_name: name,
        phone,
        website,
        email,
        street_address: street,
        city,
        region,
        postal_code: postal,
        full_address: fullAddress,
        latitude: lat,
        longitude: lng,
        categories,
        about,
        hours: Object.keys(hours).length ? hours : null,
        rating,
        review_count: reviewCount,
        logo_url: logo,
        image_urls: images,
    };
}

export function parseReviews(html: string): ReviewItem[] {
    const $ = cheerio.load(html);
    const out: ReviewItem[] = [];
    // Listing review cards; star fill width maps 20% per star
    $('.listing-review').each((_, el) => {
        const root = $(el);
        const reviewer = s(root.find('.listing-review-user-name').first().text());
        const date = s(root.find('.listing-review-date').first().text());
        const titleText = s(root.find('.listing-review-title').first().text());
        const body = s(root.find('.listing-review-desc').first().text())?.slice(0, 2000) ?? null;
        const style = root.find('.listing-review-rating .bi-front-stars').first().attr('style') ?? '';
        const pct = style.match(/width:\s*([\d.]+)%/);
        const rating = pct ? Math.round((Number.parseFloat(pct[1]) / 20) * 10) / 10 : null;
        const text = [titleText, body].filter(Boolean).join(' — ') || null;
        if (!reviewer && !text) return;
        out.push({ reviewer_name: reviewer, review_rating: rating, review_date: date, review_text: text?.slice(0, 2000) ?? null });
    });
    if (out.length) return out;
    // Legacy/alternate markup with hReview / review itemprops
    $('.hreview, [itemprop="review"]').each((_, el) => {
        const root = $(el);
        const reviewer = s(root.find('.reviewer, .fn, [itemprop="author"]').first().text());
        const rating = parseNumber(
            root.find('[itemprop="rating"]').first().text()
            ?? null,
        );
        const date = s(root.find('.dtreviewed, [itemprop="dtreviewed"], time').first().attr('title')
            ?? root.find('.dtreviewed, [itemprop="dtreviewed"], time').first().text());
        const text = s(root.find('.description, [itemprop="description"], .review-text').first().text());
        if (!reviewer && !text) return;
        out.push({ reviewer_name: reviewer, review_rating: rating, review_date: date, review_text: text?.slice(0, 2000) ?? null });
    });
    return out;
}

export class MerchantCircleClient {
    private getProxyUrl: () => Promise<string | undefined>;
    private log: (message: string) => void;
    private cookies: Record<string, string> = {};
    private warmedUp = false;

    constructor(opts: MerchantCircleClientOptions) {
        this.getProxyUrl = opts.getProxyUrl;
        this.log = opts.log;
    }

    private pickBrowser(): string {
        return BROWSERS[Math.floor(Math.random() * BROWSERS.length)];
    }

    private buildHeaders(referer?: string, cookieSnapshot?: Record<string, string>): Record<string, string> {
        const cookies = cookieSnapshot ?? this.cookies;
        const headers: Record<string, string> = {
            'User-Agent': this.pickBrowser(),
            Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
            'Accept-Language': 'en-US,en;q=0.9',
            'Upgrade-Insecure-Requests': '1',
            'Sec-Fetch-Dest': 'document',
            'Sec-Fetch-Mode': 'navigate',
            'Sec-Fetch-Site': referer ? 'same-origin' : 'none',
            'Sec-Fetch-User': '?1',
        };
        if (referer) headers.Referer = referer;
        const cookieHeader = Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join('; ');
        if (cookieHeader) headers.Cookie = cookieHeader;
        return headers;
    }

    private async fetchHtml(url: string, referer?: string, timeoutMs = 30_000): Promise<string | null> {
        const proxyUrl = await this.getProxyUrl().catch(() => undefined);
        const dispatcher = proxyUrl ? new ProxyAgent(proxyUrl) : undefined;
        const maxAttempts = 3;
        for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), timeoutMs);
            try {
                const res = await undiciFetch(url, {
                    method: 'GET',
                    headers: this.buildHeaders(referer),
                    ...(dispatcher ? { dispatcher } : {}),
                    signal: controller.signal,
                } as never);
                const setCookies = (res.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie?.() ?? [];
                Object.assign(this.cookies, parseSetCookies(setCookies));
                if (res.status === 404) return null;
                if (res.status === 403 || res.status === 429) {
                    await new Promise((r) => setTimeout(r, 800 * attempt + Math.random() * 600));
                    continue;
                }
                if (!res.ok) {
                    await new Promise((r) => setTimeout(r, 500 * attempt));
                    continue;
                }
                const body = await res.text();
                if (!body || body.length < 2000) {
                    await new Promise((r) => setTimeout(r, 500 * attempt));
                    continue;
                }
                return body;
            } catch {
                await new Promise((r) => setTimeout(r, 500 * attempt));
            } finally {
                clearTimeout(timer);
            }
        }
        return null;
    }

    async warmUp(): Promise<void> {
        if (this.warmedUp) return;
        await this.fetchHtml(BASE, undefined, 20_000).catch(() => null);
        this.warmedUp = true;
        this.log('Catalog session ready');
    }

    async searchBusinesses(keyword: string, location: string, start: number, pagesize = 20): Promise<SearchPageResult> {
        const url = `${BASE}/search?q=${encodeURIComponent(keyword)}&qn=${encodeURIComponent(location)}&pagesize=${pagesize}&start=${start}#srp`;
        const html = await this.fetchHtml(url, BASE);
        if (!html) return { cards: [], moreAvailable: false };
        const cards = parseSearchCards(html);
        // Pagination link with next start offset signals more pages
        const nextStart = start + pagesize;
        const moreAvailable = html.includes(`start=${nextStart}`);
        return { cards, moreAvailable };
    }

    async getBusinessProfile(url: string): Promise<BusinessProfile | null> {
        const clean = url.split('#')[0];
        const html = await this.fetchHtml(clean, BASE);
        if (!html) return null;
        return parseBusinessProfile(html, clean);
    }

    async getBusinessReviews(url: string, maxReviews: number): Promise<{ profile: BusinessProfile | null; reviews: ReviewItem[] }> {
        const clean = url.split('#')[0];
        const html = await this.fetchHtml(clean, BASE);
        if (!html) return { profile: null, reviews: [] };
        const profile = parseBusinessProfile(html, clean);
        const reviews = parseReviews(html).slice(0, maxReviews);
        return { profile, reviews };
    }

    /**
     * Visit the business website homepage and return the first usable
     * contact email found there, if any. Best-effort: null when the site
     * blocks us, has no email, or cannot be loaded quickly.
     */
    async discoverEmailFromWebsite(website: string | null): Promise<string | null> {
        const target = normalizeWebsiteUrl(website);
        if (!target) return null;
        const proxyUrl = await this.getProxyUrl().catch(() => undefined);
        const dispatcher = proxyUrl ? new ProxyAgent(proxyUrl) : undefined;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 20_000);
        try {
            const res = await undiciFetch(target, {
                method: 'GET',
                headers: {
                    'User-Agent': this.pickBrowser(),
                    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                    'Accept-Language': 'en-US,en;q=0.9',
                },
                ...(dispatcher ? { dispatcher } : {}),
                signal: controller.signal,
            } as never);
            if (!res.ok) return null;
            const contentType = res.headers.get('content-type') ?? '';
            if (contentType && !/text\/html/i.test(contentType) && !/text\/plain/i.test(contentType)) return null;
            const body = await res.text();
            if (!body || body.length < 500) return null;
            const emails = extractEmailsFromHtml(body);
            return emails[0] ?? null;
        } catch {
            return null;
        } finally {
            clearTimeout(timer);
        }
    }

    async fetchPageKind(url: string): Promise<{ kind: 'business' | 'search' | 'hub' | 'unknown'; html: string | null }> {
        const html = await this.fetchHtml(url, BASE);
        if (!html) return { kind: 'unknown', html: null };
        const $ = cheerio.load(html);
        if ($('.company-item').length > 0) {
            return { kind: $('h1').first().text() || url.includes('/search') ? 'search' : 'hub', html };
        }
        if ($('title').length && /merchantcircle/i.test($('title').text())) {
            return { kind: 'business', html };
        }
        return { kind: 'unknown', html };
    }
}
