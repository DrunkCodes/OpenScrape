/**
 * Directory + profile parsers for Bark.
 *
 * Directory cards are self-contained blocks; profile pages carry the same
 * structured content with richer sections (about text, overview facts,
 * categories, reviews). All parsing is tolerant: a partial card still
 * produces a usable row.
 */
import * as cheerio from 'cheerio';
import type { ProRecord } from '../types.js';
import { absoluteUrl, extractProfileId } from './slugs.js';

function decode(s: string): string {
    return String(s || '')
        .replace(/&amp;/g, '&')
        .replace(/&apos;/g, "'")
        .replace(/&#0?39;/g, "'")
        .replace(/&quot;/g, '"')
        .replace(/&nbsp;/g, ' ')
        .replace(/&#x27;/gi, "'")
        .trim();
}

function clean(s: string | undefined | null): string | undefined {
    const t = decode(String(s ?? '')).replace(/\s+/g, ' ').trim();
    return t || undefined;
}

/** Sum star icons (full + half) into a 0–5 rating. Counts one icon per image element. */
export function ratingFromStars(html: string): number | undefined {
    const $ = cheerio.load(`<div>${html}</div>`);
    let score = 0;
    let count = 0;
    $('img[src*="rating_star"]').each((_, el) => {
        const src = $(el).attr('src') || '';
        score += src.includes('rating_star_half') ? 0.5 : 1;
        count += 1;
    });
    if (!count) return undefined;
    return Math.round(score * 10) / 10;
}

/** "Certificate of Excellence, 2019" → true */
export function hasExcellenceCertificate(html: string): boolean {
    return /Certificate of Excellence/i.test(html);
}

const CARD_SPLIT = '<div class="col-12 col-md-4 text-center seller-card';

export interface ListingMeta {
    category?: string;
    location?: string;
    taskIndex?: number;
    market?: string;
}

/** Parse a directory listing page into one row per professional card. */
export function parseListingHtml(html: string, meta: ListingMeta): ProRecord[] {
    const records: ProRecord[] = [];
    const seen = new Set<string>();

    const blocks = html.split(CARD_SPLIT).slice(1);
    for (const block of blocks) {
        // A card ends at the next card or at a section boundary; blocks are
        // self-contained enough for the targeted regexes below.
        const $ = cheerio.load(`<div>${block}`);

        const href = $('a[href*="/company/"], a[href*="/b/"]').first().attr('href') || '';
        const profileUrl = absoluteUrl(href.split('?')[0]);
        if (!profileUrl || !/\/(?:company|b)\//.test(profileUrl)) continue;
        const profileId = extractProfileId(profileUrl);
        const key = profileId || profileUrl;
        if (seen.has(key)) continue;

        const name = clean($('.popular-seller-company-name').first().text());
        if (!name) continue;

        // Location sits in the <p class="text-light-grey"> right after the name.
        const cardLocation =
            clean($('.seller-name-wrapper').next('p.text-light-grey').text()) ||
            clean($('p.text-light-grey').first().text());
        const description = clean($('.company-description').first().text());
        const avatar = $('img[src*="seller.bark.com"]').first().attr('src') || $('img[src*="cloudfront.net"]').first().attr('src');
        const imageUrl = avatar ? avatar.split('!d=')[0] : undefined;

        const reviewBlockText = clean($('.popular-seller-review').first().text());

        // The card's own score block sits between the name and the embedded
        // customer review; the review carries its own star icons, so count
        // only the icons before the review starts.
        const scoreBlock = block.slice(0, block.indexOf('popular-seller-review') > 0 ? block.indexOf('popular-seller-review') : undefined);
        const rating = ratingFromStars($('.review-score', `<div>${scoreBlock}`).first().html() || '');

        const rec: ProRecord = {
            type: 'pro',
            platform: 'bark',
            featureType: 'search',
            name,
            profileUrl,
            profileId,
            category: meta.category,
            description: description || undefined,
            imageUrl,
            rating,
            certificateOfExcellence: hasExcellenceCertificate(block),
            cardLocation: cardLocation || undefined,
            cardReviews: reviewBlockText ? [{ text: reviewBlockText.slice(0, 600) }] : undefined,
            searchLocation: meta.location,
            searchTaskIndex: meta.taskIndex,
            searchTaskLabel: [meta.category, meta.location].filter(Boolean).join(' | ') || undefined,
            source: 'directory',
            leadDetails: false,
            scrapedAt: new Date().toISOString(),
        };

        // City from the card location ("New York City" → city)
        const loc = cardLocation || '';
        const locParts = loc.split(',').map((p) => clean(p) || '');
        rec.city = clean(locParts[0]);
        if (locParts.length > 1) {
            rec.country = locParts[locParts.length - 1];
        }

        records.push(rec);
        seen.add(key);
    }

    return records;
}

/** Parse the profile sidebar: name, location, rating, review count, categories. */
export function parseProfileSidebar(html: string): Partial<ProRecord> {
    const out: Partial<ProRecord> = {};
    const $ = cheerio.load(html);

    const name = clean($('h1[itemprop="name"]').first().text())
        || clean($('p.heading-text').first().text())
        || clean($('.stickysidebar .heading-text').first().text());
    if (name) out.name = name;

    const city = clean($('span[itemprop="addressLocality"]').first().text());
    const region = clean($('span[itemprop="addressRegion"]').first().text());
    if (city) out.city = city.replace(/,\s*$/, '');
    if (region) out.country = region;

    const ratingCount = Number($('span[itemprop="ratingCount"]').first().text().trim());
    if (Number.isFinite(ratingCount) && ratingCount > 0) out.reviewCount = ratingCount;
    const ratingValue = Number($('meta[itemprop="ratingValue"]').attr('content'));
    if (Number.isFinite(ratingValue) && ratingValue > 0) out.rating = ratingValue;

    const categories: string[] = [];
    $('span[itemprop="knowsAbout"]').each((_, el) => {
        const t = clean($(el).text());
        if (t) categories.push(t);
    });
    if (categories.length) out.categories = [...new Set(categories)].slice(0, 15);

    return out;
}

/** Parse the About section: description text and overview facts. */
export function parseProfileAbout(html: string): Partial<ProRecord> {
    const out: Partial<ProRecord> = {};
    const $ = cheerio.load(html);

    const about = clean($('.section-about [itemprop="description"]').first().text());
    if (about) out.description = about.slice(0, 3000);

    const overview = clean($('.section-overview').first().text()) || '';
    const responseMatch = overview.match(/(\d+\s*(?:hour|day|minute|min)s?\s+response time)/i);
    if (responseMatch) out.responseTime = clean(responseMatch[1]);
    const hiresMatch = overview.match(/(\d+)\s+hires on Bark/i);
    if (hiresMatch) {
        const hires = Number(hiresMatch[1]);
        if (Number.isFinite(hires) && hires >= 0) out.hiresOnBark = hires;
    }
    out.servicesRemotely = /Services available remotely/i.test(overview);

    return out;
}

/** Parse public reviews from a profile page. */
export function parseProfileReviews(html: string): ProRecord['cardReviews'] {
    const $ = cheerio.load(html);
    const reviews: NonNullable<ProRecord['cardReviews']> = [];
    $('div[itemprop="review"]').each((_, el) => {
        const block = $(el);
        const author = clean(block.find('[itemprop="author"]').first().text());
        const rating = Number(block.find('meta[itemprop="ratingValue"]').attr('content'));
        const date = clean(block.find('meta[itemprop="datePublished"]').attr('content'));
        const text = clean(block.find('[itemprop="description"]').first().text());
        reviews.push({
            author: author || undefined,
            rating: Number.isFinite(rating) && rating > 0 ? rating : undefined,
            date: date || undefined,
            text: text ? text.slice(0, 1000) : undefined,
        });
    });
    return reviews.length ? reviews.slice(0, 10) : undefined;
}

const BARK_HOST_JUNK =
    /bark\.com|trustpilot|cloudflare|google|facebook\.net|datadog|bugsnag|w3\.org|schema\.org|typeform|lightgallery|cloudinary|gstatic|fonts\.|euob|obseu|yougreencolumn|outbrain|taboola|criteo|doubleclick|adservice|adsystem|adsrvr|rubiconproject|pubmatic|indexww|casalemedia|openx|adnxs/i;

/**
 * Pull the professional's own website from a profile payload.
 * Strict: profile pages embed asset/analytics URLs, so a candidate must look
 * like a deliberate website link, not markup that leaked into a string.
 */
export function extractExternalWebsite(html: string): string | undefined {
    const decoded = html.replace(/\\u002F/gi, '/');
    const re = /https?:\/\/(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/[^\s"'\\<>]*)?/gi;
    for (const m of decoded.matchAll(re)) {
        const raw = m[0].replace(/[\\,;]+$/, '');
        if (raw.length > 120 || BARK_HOST_JUNK.test(raw)) continue;
        try {
            const u = new URL(raw);
            if (!/^https?:$/.test(u.protocol)) continue;
            if (!u.hostname.includes('.')) continue;
            if (u.hostname.split('.').length < 2) continue;
            if (/\.(m3u8|mp4|jpe?g|png|gif|webp|css|js|woff2?|svg|ico)$/i.test(u.pathname)) continue;
            // Markup that leaked into a string (encoded tags, entities, percent-encoded paths)
            if (/%3c|%3e|%20|&[a-z]+;|<|>/.test(u.pathname + u.search)) continue;
            // Known asset/tooling hosts that commonly appear on profile pages
            if (/bohemiancoding|sketch|figma|canva|adobe|fonts\.|static\.|assets?\.|cdn\.|unpkg\.com|jsdelivr|cloudfront\.net/i.test(u.hostname)) continue;
            // Path must be shallow — real business links are homepages or one level deep
            const depth = u.pathname.split('/').filter(Boolean).length;
            if (depth > 2) continue;
            return `${u.protocol}//${u.hostname}`;
        } catch {
            /* ignore */
        }
    }
    return undefined;
}

export function mergeRecord(base: ProRecord, extra: Partial<ProRecord>): ProRecord {
    const out = { ...base };
    for (const [k, v] of Object.entries(extra)) {
        if (v == null || v === '') continue;
        (out as Record<string, unknown>)[k] = v;
    }
    out.scrapedAt = new Date().toISOString();
    return out;
}
