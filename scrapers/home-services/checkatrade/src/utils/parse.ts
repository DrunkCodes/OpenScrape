/**
 * Turn collected pages into clean business rows. Pure functions: no network, no
 * logging, and no source payloads are ever attached to a record.
 */
import * as cheerio from 'cheerio';
import type { ReviewRecord, TradeRecord } from '../types.js';
import { extractMemberId, profileUrl } from './slugs.js';

function clean(value: unknown): string {
    return String(value ?? '')
        .replace(/\s+/g, ' ')
        .replace(/\u00a0/g, ' ')
        .trim();
}

/**
 * Normalize UK numbers to +44 form. Only UK-format numbers are accepted: an
 * international +44/0044 form or a national form starting with 0.
 */
export function normalizeUkPhone(raw: string): string | undefined {
    const s = clean(raw);
    if (!s) return undefined;
    const digits = s.replace(/\D/g, '');
    if (!digits) return undefined;

    let national: string;
    if (s.startsWith('+44')) national = digits.startsWith('44') ? digits.slice(2) : digits;
    else if (digits.startsWith('0044')) national = digits.slice(4);
    else if (digits.startsWith('44') && digits.length >= 12) national = digits.slice(2);
    else if (digits.startsWith('0')) national = digits.slice(1);
    else return undefined;

    // UK national numbers: 9 digits (e.g. 0117 496 0123) or 10 (e.g. 07453 348767).
    if (!/^[1-9]\d{8,9}$/.test(national)) return undefined;
    return `+44${national}`;
}

function extractJsonLdBlocks(html: string): unknown[] {
    const out: unknown[] = [];
    const re = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(html))) {
        try {
            out.push(JSON.parse(m[1]));
        } catch {
            /* ignore malformed blocks */
        }
    }
    return out;
}

function isBusinessType(type: unknown): boolean {
    const types = Array.isArray(type) ? type : [type];
    return types.some(
        (t) =>
            typeof t === 'string' &&
            /LocalBusiness|HomeAndConstructionBusiness|ProfessionalService|Organization/i.test(t),
    );
}

function toNumber(value: unknown): number | undefined {
    const n = Number(value);
    return Number.isFinite(n) ? n : undefined;
}

function firstString(value: unknown): string | undefined {
    if (Array.isArray(value)) {
        const found = value.map(clean).filter(Boolean);
        return found[0];
    }
    const s = clean(value);
    return s || undefined;
}

/** Split a comma-separated list without breaking parenthesised entries. */
function splitList(value: string): string[] {
    const parts: string[] = [];
    let depth = 0;
    let current = '';
    for (const char of value) {
        if (char === '(') depth += 1;
        if (char === ')') depth = Math.max(0, depth - 1);
        if (char === ',' && depth === 0) {
            parts.push(current);
            current = '';
            continue;
        }
        current += char;
    }
    parts.push(current);
    return parts;
}

function toStringList(value: unknown, cap = 40): string[] {
    const list = Array.isArray(value)
        ? value
        : typeof value === 'string'
          ? splitList(value)
          : [];
    const out: string[] = [];
    for (const item of list) {
        const s = clean(item);
        if (s && !out.includes(s)) out.push(s);
        if (out.length >= cap) break;
    }
    return out;
}

/** Parse one review object from a profile page. */
function parseReviewEntry(raw: unknown): ReviewRecord | null {
    if (!raw || typeof raw !== 'object') return null;
    const j = raw as Record<string, unknown>;
    const authorObj = j.author as Record<string, unknown> | undefined;
    const ratingObj = j.reviewRating as Record<string, unknown> | undefined;
    const body = clean(j.reviewBody ?? j.description ?? j.text);
    const title = clean(j.name ?? j.headline);
    const out: ReviewRecord = {};
    const author = clean(typeof authorObj?.name === 'string' ? authorObj.name : (j.author as string) ?? '');
    if (author) out.author = author;
    const date = clean(j.datePublished);
    if (date) out.date = date;
    const rating = toNumber(ratingObj?.ratingValue ?? j.ratingValue);
    if (rating != null) out.rating = rating;
    if (title) out.title = title.slice(0, 200);
    if (body) out.body = body.slice(0, 800);
    return Object.keys(out).length ? out : null;
}

/**
 * Parse a search listing into business rows.
 * @param html Collected page
 * @param meta Traceability for the originating search task
 */
export function parseDirectoryListing(
    html: string,
    meta: { trade?: string; location?: string; taskIndex?: number; taskLabel?: string },
): TradeRecord[] {
    const $ = cheerio.load(html);
    const byId = new Map<string, TradeRecord>();

    $('li').each((_, el) => {
        const $card = $(el);
        const anchors = $card.find('a[href*="/trades/"]');
        if (!anchors.length) return;

        const href = anchors.first().attr('href') || $card.find('meta[itemprop="url"]').attr('content') || '';
        const memberId = extractMemberId(href);
        if (!memberId) return;

        // Some card variants split or hide parts of the name, so take the most
        // complete candidate rather than the first one found.
        const GENERIC_LABELS = /^(icon|icon hovered|checkatrade|guarantee badge|request a quote animation|log in to your account|review a trade|join checkatrade)$/i;
        const nameCandidates = [
            clean($card.attr('aria-label')),
            clean($card.find('[itemprop="name"]').first().text()),
            clean($card.find('h4').first().text()),
        ].filter((candidate) => candidate.length > 1 && !GENERIC_LABELS.test(candidate));
        const name = nameCandidates.sort((a, b) => b.length - a.length)[0];
        if (!name) return;

        const text = clean($card.text());

        // Score + review count are shown together, e.g. "9.93(191 reviews)".
        let score: number | undefined;
        let reviewCount: number | undefined;
        const ratingMatch = text.match(/(\d{1,2}(?:\.\d{1,2})?)\s*\(\s*([\d,]+)\s*reviews?\s*\)/i);
        if (ratingMatch) {
            score = toNumber(ratingMatch[1].replace(',', '.'));
            reviewCount = toNumber(ratingMatch[2].replace(/,/g, ''));
        }
        if (score == null) {
            const fallback = toNumber($card.find('[class*="text-secondary-100"]').first().text());
            if (fallback != null && fallback > 0 && fallback <= 10) score = fallback;
        }
        // A score of 0 or above 10 is not a real Checkatrade rate.
        if (score != null && (score <= 0 || score > 10)) score = undefined;
        if (reviewCount != null && reviewCount <= 0) reviewCount = undefined;

        const phoneRaw =
            $card.find('meta[itemprop="telephone"]').attr('content') ||
            $card.find('a[href^="tel:"]').attr('href')?.replace(/^tel:/i, '') ||
            '';
        const phone = normalizeUkPhone(phoneRaw) ?? undefined;

        const imageUrl =
            clean($card.find('meta[itemprop="logo"]').attr('content')) ||
            clean($card.find('img').first().attr('src')) ||
            undefined;

        const description = clean($card.find('meta[itemprop="description"]').attr('content')) || undefined;
        const areaServed =
            clean($card.find('meta[itemprop="areaServed"]').attr('content')) ||
            clean($card.find('meta[itemprop="location"]').attr('content')) ||
            clean(text.match(/operates in\s+([A-Za-z\s'&-]+?)(?:Services|$)/i)?.[1]) ||
            undefined;

        // Skills listed on the card ("Services & skills" block).
        const heading = $card
            .find('h5')
            .filter((_, h) => /services\s*&\s*skills/i.test($(h).text()))
            .first();
        const skills = heading.length
            ? heading
                  .next()
                  .find('span')
                  .map((_, s) => clean($(s).text()))
                  .get()
                  .filter(Boolean)
                  .slice(0, 20)
            : [];

        const guarantee = clean(text.match(/£[\d,]+ guarantee/i)?.[0]) || undefined;

        const record: TradeRecord = {
            type: 'trade',
            featureType: 'search',
            platform: 'checkatrade',
            name,
            profileUrl: profileUrl(memberId),
            memberId,
            phone,
            phones: phone ? [phone] : undefined,
            imageUrl,
            description,
            areaServed,
            location: areaServed ?? meta.location,
            town: areaServed ?? meta.location,
            primaryCategory: skills[0] ?? meta.trade,
            skills: skills.length ? skills : undefined,
            score,
            ratingScale: score != null ? 10 : undefined,
            reviewCount,
            guarantee,
            profileDetails: false,
            searchTrade: meta.trade,
            searchLocation: meta.location,
            searchTaskIndex: meta.taskIndex,
            searchTaskLabel: meta.taskLabel,
            scrapedAt: new Date().toISOString(),
        };

        byId.set(memberId, record);
    });

    return [...byId.values()];
}

/**
 * Enrich a row from its profile page: company details, contact numbers, skills,
 * services, vetting information, membership date, and recent reviews.
 */
export function parseProfilePage(
    html: string,
    base: TradeRecord,
    options: { maxReviews?: number } = {},
): Partial<TradeRecord> {
    const out: Partial<TradeRecord> = { profileDetails: true };
    const maxReviews = Math.max(0, options.maxReviews ?? 3);

    for (const block of extractJsonLdBlocks(html)) {
        if (!block || typeof block !== 'object') continue;
        const j = block as Record<string, unknown>;

        if (isBusinessType(j['@type'])) {
            if (j.name) out.name = clean(j.name);
            if (j.description) out.summary = clean(j.description);

            const phone = normalizeUkPhone(clean(j.telephone));
            if (phone) {
                out.phone = phone;
                out.phones = [phone];
            }

            const addr = j.address as Record<string, unknown> | undefined;
            if (addr) {
                if (addr.addressLocality) out.town = clean(addr.addressLocality);
                if (addr.postalCode) out.postcode = clean(addr.postalCode);
            }

            const area = firstString(j.areaServed);
            if (area) out.areaServed = area;

            const knows = toStringList(j.knowsAbout);
            if (knows.length) out.skills = knows;

            const agg = j.aggregateRating as Record<string, unknown> | undefined;
            if (agg) {
                const score = toNumber(agg.ratingValue);
                if (score != null) {
                    out.score = score;
                    out.ratingScale = toNumber(agg.bestRating) ?? 10;
                }
                const reviewCount = toNumber(agg.reviewCount ?? agg.ratingCount);
                if (reviewCount != null) out.reviewCount = reviewCount;
            }

            if (Array.isArray(j.review) && maxReviews > 0) {
                const reviews = j.review
                    .map(parseReviewEntry)
                    .filter((r): r is ReviewRecord => r !== null)
                    .slice(0, maxReviews);
                if (reviews.length) out.reviews = reviews;
            }

            if (typeof j.image === 'string' && !out.imageUrl) out.imageUrl = clean(j.image);
        }

        if (/^Service$/i.test(clean(j['@type']))) {
            const services = toStringList(j.serviceType);
            if (services.length) out.services = services;
        }
    }

    // Company info that only exists in the rendered section.
    const visible = clean(html.replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<[^>]+>/g, ' '));

    const memberSince = clean(visible.match(/member since\s+([A-Za-z]+\s+\d{4})/i)?.[1]);
    if (memberSince) out.memberSince = memberSince;

    const vetting = visible.match(/passed up to\s+(\d+)\s+Checkatrade vetting checks/i)?.[1];
    if (vetting) out.vettingChecks = toNumber(vetting);

    const guarantee = clean(visible.match(/£[\d,]+ guarantee/i)?.[0]);
    if (guarantee) out.guarantee = guarantee;

    const primaryCategory = clean(html.match(/"primaryCategory":\{"id":\d+,"label":"([^"]+)"/)?.[1]);
    if (primaryCategory) out.primaryCategory = primaryCategory;

    if (!out.primaryCategory) {
        const titleSegment = clean(html.match(/<title[^>]*>[^<|]*\|\s*([^|<]+)/i)?.[1]);
        if (titleSegment && !/checkatrade/i.test(titleSegment)) out.primaryCategory = titleSegment;
    }

    // Photos published on the profile.
    const photos = [...new Set([...html.matchAll(/https:\/\/api\.checkatrade\.com\/[^"'\\ ]+\/content/gi)].map((m) => clean(m[0])))];
    if (photos.length) out.photos = photos.slice(0, 10);

    if (!out.location) {
        out.location = out.town ?? out.areaServed ?? base.location;
    }

    return out;
}

/** Merge parsed values onto a row without dropping existing data. */
export function mergeTrade(base: TradeRecord, extra: Partial<TradeRecord>): TradeRecord {
    const out: TradeRecord = { ...base };
    for (const [key, value] of Object.entries(extra)) {
        if (value === undefined || value === null || value === '') continue;
        const k = key as keyof TradeRecord;
        const isEmptyArray = Array.isArray((out as Record<string, unknown>)[key]) && ((out as Record<string, unknown>)[key] as unknown[]).length === 0;
        if (
            out[k] === undefined ||
            out[k] === null ||
            out[k] === '' ||
            isEmptyArray ||
            key === 'name' ||
            key === 'score' ||
            key === 'reviewCount' ||
            key === 'profileDetails' ||
            key === 'contactDiscovery'
        ) {
            (out as Record<string, unknown>)[key] = value;
        }
    }
    out.scrapedAt = new Date().toISOString();
    return out;
}

export { clean as cleanText };
