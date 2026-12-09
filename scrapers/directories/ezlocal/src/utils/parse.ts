/**
 * EZlocal parsers: results cards and business pages.
 *
 * Everything is add-only — a field that cannot be found is simply left out of
 * the patch, and the caller merges it onto the row it already has.
 */

import * as cheerio from 'cheerio';
import type { BusinessRecord, ReviewItem } from '../types.js';
import { absoluteUrl, cleanProfileUrl, extractBusinessId } from './urls.js';
import { nowIso, truncate } from './mapping.js';

function clean(s: string): string {
    return String(s || '').replace(/\s+/g, ' ').trim();
}

function decodeEntities(s: string): string {
    return String(s || '')
        .replace(/&amp;/g, '&')
        .replace(/&apos;/g, "'")
        .replace(/&#39;/g, "'")
        .replace(/&quot;/g, '"')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .trim();
}

function formatPhone(raw?: string): string | undefined {
    const value = clean(raw || '');
    if (!value) return undefined;
    const digits = value.replace(/\D/g, '');
    const ten = digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits;
    if (ten.length === 10) return `(${ten.slice(0, 3)}) ${ten.slice(3, 6)}-${ten.slice(6)}`;
    return value;
}

export interface ListingMeta {
    keyword?: string;
    location?: string;
    taskIndex?: number;
    taskLabel?: string;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyCheerio = cheerio.Cheerio<any>;

function isUsable(value: string | undefined): value is string {
    if (!value) return false;
    const v = value.trim().toLowerCase();
    return Boolean(v) && v !== 'undefined' && v !== 'null' && v !== 'n/a' && v !== '-';
}

/** Strip the leading "1. " / "26. " rank from a card title. */
function stripRank(name: string): string {
    return clean(name).replace(/^\d+\.\s*/, '');
}

/**
 * Star rating travels on the card as a `gstarsN` class (0–5).
 * A 0 means "no rating published", not a zero-star business.
 */
function readCardRating(card: AnyCheerio): number | undefined {
    const cls = card.find('[class*="gstars"]').first().attr('class') || '';
    const m = cls.match(/gstars(\d)/i);
    if (!m) return undefined;
    const n = Number.parseInt(m[1]!, 10);
    return n > 0 ? n : undefined;
}

/** Extra badges on a card ("Open 24 Hours", "Credit Cards Accepted", …). */
function readCardBadges(card: AnyCheerio): string[] {
    return card
        .find('span.badge')
        .map((_, el) => clean(cheerio.load(el).text()))
        .get()
        .filter((t) => t.length > 1)
        .slice(0, 8);
}

/** Parse a results page into one row per business. */
export function parseSearchResults(html: string, meta: ListingMeta): BusinessRecord[] {
    const $ = cheerio.load(html);
    const byUrl = new Map<string, BusinessRecord>();
    const scrapedAt = nowIso();

    $('div.result.vcard').each((_, el) => {
        const card = $(el);
        const link = card.find('a.stretched-link[href]').first().attr('href') || '';
        if (!link) return;
        const profileId = extractBusinessId(link);
        if (!profileId) return;
        const profileUrl = cleanProfileUrl(absoluteUrl(link));

        const rawName = decodeEntities(clean(card.find('h3.fn.org').first().text()));
        const name = stripRank(rawName);
        if (!name || name.length < 2) return;
        if (byUrl.has(profileUrl)) return;

        const phone = formatPhone(card.find('p.mb-0 span.fw-bold').first().text());

        // Address spans: street, city, state, zip in order.
        const addrSpans = card
            .find('p.mb-0')
            .first()
            .find('span')
            .map((_, s) => clean($(s).text()))
            .get()
            .filter((t) => t && !/^\(\d{3}\)/.test(t));
        let street: string | undefined;
        let city: string | undefined;
        let state: string | undefined;
        let zipCode: string | undefined;
        if (addrSpans.length >= 4) {
            [street, city, state, zipCode] = addrSpans;
        } else if (addrSpans.length === 3) {
            [city, state, zipCode] = addrSpans;
        } else if (addrSpans.length === 2) {
            [city, state] = addrSpans;
        } else if (addrSpans.length === 1) {
            city = addrSpans[0];
        }
        if (state) state = state.toUpperCase();
        if (zipCode && !/^\d{5}/.test(zipCode)) {
            city = [city, state].filter(Boolean).join(', ') || undefined;
            state = undefined;
            zipCode = undefined;
        }

        const badges = readCardBadges(card);

        const record: BusinessRecord = {
            type: 'business',
            platform: 'ezlocal',
            featureType: 'search',
            name,
            profileUrl,
            profileId,
            phone,
            street: isUsable(street) ? street : undefined,
            city: isUsable(city) ? city : undefined,
            state: isUsable(state) ? state : undefined,
            zipCode: isUsable(zipCode) ? zipCode : undefined,
            country: 'US',
            rating: readCardRating(card),
            amenities: badges.length ? badges : undefined,
            source: 'directory',
            detailsFetched: false,
            leadDetails: false,
            searchKeyword: meta.keyword,
            searchLocation: meta.location,
            searchTaskIndex: meta.taskIndex,
            searchTaskLabel: meta.taskLabel,
            scrapedAt,
        };
        const parts = [record.street, record.city, record.state, record.zipCode].filter(Boolean);
        if (parts.length) record.location = parts.join(', ');
        byUrl.set(profileUrl, record);
    });

    return [...byUrl.values()];
}

/** Total result count announced on a results page, when shown. */
export function extractTotalCount(html: string): number | null {
    const m = html.match(/Results\s+[\d,]+\s*-\s*[\d,]+\s+of\s+([\d,]+)/i);
    if (!m) return null;
    const n = Number.parseInt(m[1]!.replace(/,/g, ''), 10);
    return Number.isFinite(n) && n > 0 ? n : null;
}

/** Whether a results page has a further page after `page`. */
export function hasNextPage(html: string, page: number): boolean {
    const $ = cheerio.load(html);
    const links = $('ul.pagination a.page-link[href]')
        .map((_, el) => $(el).attr('href') || '')
        .get();
    return links.some((href) => new RegExp(`[?&]p=${page + 1}\\b`).test(href));
}

/** Category path from the page's breadcrumb trail. */
function readBreadcrumbs($: cheerio.CheerioAPI): string[] {
    return $('ol.breadcrumb li')
        .map((_, el) => clean($(el).text()))
        .get()
        .filter((t) => t && t.toLowerCase() !== 'home');
}

/** Public reviews carried on a business page. */
function readReviews($: cheerio.CheerioAPI): ReviewItem[] {
    const out: ReviewItem[] = [];
    // Review blocks pair a reviewer link with a date and body text.
    $('a[href*="/users/view.aspx"]').each((_, el) => {
        const author = clean($(el).text());
        const block = $(el).closest('div, li, section');
        const text = clean(block.text()).slice(0, 2000); // review body window (kept verbatim for snippet fidelity)
        if (!author || author.length < 2) return;
        const date = text.match(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/)?.[0]
            || text.match(/\d{1,2}\/\d{1,2}\/\d{4}/)?.[0];
        const body = text
            .replace(author, '')
            .replace(date || '', '')
            .replace(/^[^a-zA-Z0-9]+/, '')
            .trim()
            .slice(0, 2000);
        if (!body || body.length < 10) return;
        out.push({
            author,
            date: date || undefined,
            text: body,
        });
    });
    return out.slice(0, 20);
}

/** Parse a business page into a partial row. */
export function parseBusinessPage(html: string, base: BusinessRecord): Partial<BusinessRecord> {
    const $ = cheerio.load(html);
    const out: Partial<BusinessRecord> = {};

    // ── Structured business data on the page ──
    for (const el of $('script[type="application/ld+json"]').toArray()) {
        try {
            const json = JSON.parse($(el).html() || '{}');
            const nodes = Array.isArray(json) ? json : [json];
            for (const node of nodes) {
                if (!node || typeof node !== 'object') continue;
                if (typeof node['@type'] !== 'string' || !/Business|Organization/i.test(node['@type'])) continue;
                if (node.name) out.name = decodeEntities(clean(String(node.name)));
                if (node.telephone) out.phone = formatPhone(String(node.telephone));
                const addr = node.address || {};
                if (addr.streetAddress) out.street = decodeEntities(clean(String(addr.streetAddress)));
                if (addr.addressLocality) out.city = decodeEntities(clean(String(addr.addressLocality)));
                if (addr.addressRegion) out.state = clean(String(addr.addressRegion)).toUpperCase();
                if (addr.postalCode) out.zipCode = clean(String(addr.postalCode));
                if (addr.addressCountry) out.country = clean(String(addr.addressCountry));
                const geo = node.geo || {};
                const lat = Number(geo.latitude);
                const lng = Number(geo.longitude);
                if (Number.isFinite(lat) && lat !== 0) out.lat = lat;
                if (Number.isFinite(lng) && lng !== 0) out.lng = lng;
                const ratingValue = Number(node.aggregateRating?.ratingValue);
                const reviewCount = Number(node.aggregateRating?.reviewCount ?? node.aggregateRating?.ratingCount);
                if (Number.isFinite(ratingValue) && ratingValue > 0) out.rating = ratingValue;
                if (Number.isFinite(reviewCount) && reviewCount > 0) out.reviewCount = reviewCount;
                const sameAs = Array.isArray(node.sameAs) ? node.sameAs : node.sameAs ? [node.sameAs] : [];
                const site = sameAs.find((u: unknown) => typeof u === 'string' && /^https?:/i.test(String(u)));
                if (site && !/ezlocal\.com/i.test(String(site))) out.website = clean(String(site));
            }
        } catch {
            /* ignore malformed data */
        }
    }

    // ── On-page fallbacks ──
    const heading = clean($('h1.display-2, h1').first().text());
    if (!out.name && heading) out.name = decodeEntities(heading);

    const tel = $('a[href^="tel:"]').first().attr('href');
    if (!out.phone && tel) out.phone = formatPhone(tel.replace(/^tel:/i, ''));

    // The profile links its own page as the "website" when the business
    // published no external site — only keep genuinely external links.
    for (const el of $('p.website a.url[href], a.url[href]').toArray()) {
        const href = ($(el).attr('href') || '').trim();
        if (!href || /ezlocal\.com/i.test(href)) continue;
        if (/^https?:\/\//i.test(href)) {
            out.website = href.split('?')[0]!.replace(/\/+$/, '');
            break;
        }
    }

    const crumbs = readBreadcrumbs($);
    if (crumbs.length) {
        // ["NY", "New York", "Residential Plumber"] → category is last.
        const category = crumbs[crumbs.length - 1]!;
        if (isUsable(category)) {
            out.category = category;
            out.categories = crumbs;
        }
    }

    const about = clean($('h4:contains("About this business") + div').first().text())
        || clean($('meta[name="description"]').attr('content') || '');
    if (isUsable(about)) out.description = truncate(decodeEntities(about), 2000);

    if (!out.rating) {
        const ratingText = $('h4.mb-0').first().text();
        const parsed = Number.parseFloat(ratingText);
        if (Number.isFinite(parsed) && parsed > 0 && parsed <= 5) out.rating = parsed;
    }
    if (!out.reviewCount) {
        const m = $('body').text().match(/Total Reviews:\s*(\d+)/i);
        const n = m ? Number.parseInt(m[1]!, 10) : NaN;
        if (Number.isFinite(n) && n > 0) out.reviewCount = n;
    }

    const reviews = readReviews($);
    if (reviews.length) {
        out.reviews = reviews;
        if (!out.reviewCount) out.reviewCount = reviews.length;
    }

    if (out.claimed === undefined) {
        if (/Claim this profile/i.test(html)) out.claimed = false;
    }

    const parts = [out.street ?? base.street, out.city ?? base.city, out.state ?? base.state, out.zipCode ?? base.zipCode].filter(Boolean);
    if (parts.length) out.location = parts.join(', ');

    return out;
}

/** Merge a patch onto a row — only non-empty values overwrite, nothing is removed. */
export function mergeRecord(base: BusinessRecord, extra: Partial<BusinessRecord>): BusinessRecord {
    const out = { ...base } as BusinessRecord & Record<string, unknown>;
    for (const [key, value] of Object.entries(extra)) {
        if (value == null || value === '') continue;
        if (Array.isArray(value) && !value.length) continue;
        out[key] = value;
    }
    out.scrapedAt = nowIso();
    return out as BusinessRecord;
}
