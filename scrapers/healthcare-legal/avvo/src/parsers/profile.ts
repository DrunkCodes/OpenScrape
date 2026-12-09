// ============================================================================
// Parse Profile Page - Extract detailed lawyer data from profile pages
//
// The page carries a structured data block for each lawyer that is specific to
// that person (their site, their areas of practice, their bar licence, their
// rating, their awards). That block is the primary source; HTML selectors are
// only a fallback.
//
// Deliberately NOT used: page-wide keyword scans for practice areas. Every
// profile page embeds a full practice-area picker, so a whole-page scan returns
// the same list for every lawyer — wrong data that looks plausible.
// ============================================================================

import * as cheerio from 'cheerio';
import type { LawyerRecord } from '../types.js';

/** Directories, aggregators and social networks are not the lawyer's website. */
const NON_WEBSITE_HOSTS =
    /avvo\.com|superlawyers\.com|bestlawyers\.com|lawyers\.com|martindale\.com|justia\.com|findlaw\.com|nolo\.com|lawinfo\.com|expertise\.com|chambers(andpartners)?\.com|lawyersofdistinction\.com|jdjournal\.com|statebar|bar\.com|facebook\.com|fb\.com|instagram\.com|linkedin\.com|twitter\.com|x\.com|youtube\.com|tiktok\.com|pinterest\.com|snapchat\.com|threads\.net|t\.me|nextdoor\.com|yelp\.com|google\.com|maps\.app|apple\.com|internetbrands\.com/i;

export function parseProfilePage(
    html: string,
    profileUrl: string,
    practiceArea: string,
    location: string,
    existingData?: Partial<LawyerRecord>,
): Partial<LawyerRecord> {
    const $ = cheerio.load(html);
    const result: Partial<LawyerRecord> = {
        ...existingData,
        enriched: true,
        source: profileUrl,
    };

    const node = pickProfileNode($);

    if (node) {
        // Structured block — lawyer-specific, so it wins over anything already
        // carried from the listing row for the same field.
        const ld = mapProfileNode(node);
        for (const [key, value] of Object.entries(ld)) {
            if (value !== undefined && value !== null) {
                (result as Record<string, unknown>)[key] = value;
            }
        }
    }

    if (!result.name || result.name === 'Unknown') {
        result.name =
            $("h1.attorney-name, h1.name, [class*='attorney-name'], [itemprop='name']").first().text().trim() ||
            $('meta[property="og:title"]').attr('content')?.split('|')[0]?.trim() ||
            $('title').text().split('|')[0]?.split('-')[0]?.trim() ||
            'Unknown';
    }

    if (!result.phone) {
        result.phone = extractPhoneFromProfile($) || null;
    }

    // Website: never the lawyer's own directory profile. The structured block
    // lists their external presences first, so it is preferred; HTML falls back
    // to the site link the page itself displays.
    result.website =
        extractWebsiteFromSameAs(node) ||
        extractWebsiteFromProfile($, profileUrl) ||
        null;

    if (!result.email) {
        result.email = extractEmailFromProfile($) || null;
    }

    if (!result.rating) {
        result.rating = extractRatingFromProfile($) ?? null;
    }

    if (!result.reviewCount) {
        result.reviewCount = extractReviewCountFromProfile($) ?? null;
    }

    result.practiceAreas =
        extractAreasFromNode(node) ??
        extractPracticeAreaFromHeader($) ??
        result.practiceAreas ??
        undefined;

    if (!result.firmName) {
        result.firmName = extractFirmFromProfile($, result.name) || null;
    }

    result.licensedSince =
        extractLicensedSinceFromNode(node) ?? extractLicensedSince($) ?? result.licensedSince ?? null;

    result.yearsExperience =
        extractYearsExperience($) ??
        (result.licensedSince ? Math.max(0, new Date().getFullYear() - result.licensedSince) : null) ??
        result.yearsExperience ??
        null;

    if (!result.imageUrl || typeof result.imageUrl !== 'string') {
        result.imageUrl = extractImage($) || null;
    }

    if (!result.avvoId || !/\d{4,}/.test(result.avvoId)) {
        // The directory ID is the trailing number in the profile slug.
        const idMatch = profileUrl.match(/-(\d{4,})\.html/);
        if (idMatch) {
            result.avvoId = idMatch[1];
        }
    }

    if (!result.city || !result.state) {
        const locationData = extractLocationFromProfile($);
        if (locationData.city && !result.city) result.city = locationData.city;
        if (locationData.state && !result.state) result.state = locationData.state;
    }

    if (!result.searchPracticeArea && practiceArea) result.searchPracticeArea = practiceArea;
    if (!result.searchLocation && location) result.searchLocation = location;

    return result;
}

// ── Structured data ─────────────────────────────────────────────────────────

type JsonObject = Record<string, unknown>;

function pickProfileNode($: cheerio.CheerioAPI): JsonObject | null {
    let best: JsonObject | null = null;
    let bestScore = 0;

    $('script[type="application/ld+json"]').each((_, element) => {
        let data: unknown;
        try {
            data = JSON.parse($(element).html() || '');
        } catch {
            return;
        }

        for (const candidate of flattenCandidates(data)) {
            if (!candidate || typeof candidate !== 'object') continue;
            const score = scoreProfileNode(candidate as JsonObject);
            if (score > bestScore) {
                bestScore = score;
                best = candidate as JsonObject;
            }
        }
    });

    return bestScore >= 3 ? best : null;
}

function flattenCandidates(data: unknown, depth = 0): unknown[] {
    if (depth > 3 || !data || typeof data !== 'object') return [data];
    if (Array.isArray(data)) return data.flatMap((item) => flattenCandidates(item, depth + 1));
    return [data];
}

/** A node is lawyer-specific when it carries person/credential fields, not just page metadata. */
function scoreProfileNode(node: JsonObject): number {
    const type = String(node['@type'] ?? '');
    let score = 0;
    if (/Person|Attorney|LocalBusiness|ProfessionalService/i.test(type)) score += 2;
    if (Array.isArray(node.knowsAbout) || Array.isArray(node.hasCredential)) score += 3;
    if (Array.isArray(node.sameAs) || Array.isArray(node.award)) score += 2;
    if (typeof node.telephone === 'string') score += 1;
    return score;
}

function mapProfileNode(node: JsonObject): Partial<LawyerRecord> {
    const address = asObject(node.address);
    const rating = asObject(node.aggregateRating);

    return {
        name: asString(node.name),
        phone: asString(node.telephone),
        email: asString(node.email),
        firmName: asString(asObject(node.worksFor)?.name),
        imageUrl: asImageUrl(node.image),
        rating: toNumber(rating?.ratingValue),
        reviewCount: toInteger(rating?.reviewCount),
        city: asString(address?.addressLocality),
        state: asString(address?.addressRegion),
    };
}

function extractAreasFromNode(node: JsonObject | null): string[] | null {
    const areas = asStringArray(node?.knowsAbout)
        .map((a) => a.replace(/\s+/g, ' ').trim())
        .filter((a) => a.length > 0 && a.length < 60);

    const unique = [...new Set(areas)].slice(0, 10);
    return unique.length ? unique : null;
}

function extractWebsiteFromSameAs(node: JsonObject | null): string | undefined {
    for (const raw of asStringArray(node?.sameAs)) {
        const url = normalizeHttpUrl(raw);
        if (!url) continue;
        const host = hostOf(url);
        if (!host || NON_WEBSITE_HOSTS.test(host)) continue;
        return url;
    }
    return undefined;
}

function extractLicensedSinceFromNode(node: JsonObject | null): number | undefined {
    for (const credential of asArray(node?.hasCredential)) {
        const record = asObject(credential);
        if (!record) continue;
        const year = yearOf(record.dateCreated ?? record.datePublished ?? record.validFrom);
        if (year) return year;
    }

    const years = toInteger(node?.yearsExperience) ?? toInteger(node?.yearsInPractice);
    return years ? new Date().getFullYear() - years : undefined;
}

// ── HTML fallbacks ──────────────────────────────────────────────────────────

function extractPhoneFromProfile($: cheerio.CheerioAPI): string | undefined {
    const tel = $('a[href^="tel:"]').first().attr('href');
    if (tel) {
        const fromHref = tel.replace('tel:', '').trim();
        if (fromHref) return fromHref;
    }

    const bodyText = $('body').text().replace(/\s+/g, ' ');
    const match = bodyText.match(/\+?1?\s*\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}/);
    return match ? match[0].trim() : undefined;
}

/**
 * The site link the page displays for this lawyer. The page marks it with a
 * website class; the directory's own links and social networks are rejected.
 */
function extractWebsiteFromProfile($: cheerio.CheerioAPI, profileUrl: string): string | undefined {
    const ownHost = hostOf(profileUrl);
    const candidates: string[] = [];

    $('a[class*="website"], a[class*="cta-website"]').each((_, el) => {
        const href = $(el).attr('href');
        if (href) candidates.push(href);
    });

    $('[class*="website"] a[href^="http"]').each((_, el) => {
        const href = $(el).attr('href');
        if (href) candidates.push(href);
    });

    for (const raw of candidates) {
        const url = normalizeHttpUrl(raw);
        if (!url) continue;
        const host = hostOf(url);
        if (!host || host === ownHost || NON_WEBSITE_HOSTS.test(host)) continue;
        return url;
    }

    return undefined;
}

function extractEmailFromProfile($: cheerio.CheerioAPI): string | undefined {
    const mailto = $('a[href^="mailto:"]').first().attr('href');
    if (mailto) return mailto.replace('mailto:', '').trim();
    return undefined;
}

function extractRatingFromProfile($: cheerio.CheerioAPI): number | undefined {
    const fromMeta = $('meta[itemprop="ratingValue"]').attr('content');
    if (fromMeta) return toNumber(fromMeta);

    // Visible rating is rendered as a 0–10 score beside the review count.
    const fromState = $('[itemprop="ratingValue"], [class*="ratingValue"]').first().text().trim();
    return toNumber(fromState);
}

function extractReviewCountFromProfile($: cheerio.CheerioAPI): number | undefined {
    const fromMeta = $('meta[itemprop="reviewCount"]').attr('content');
    if (fromMeta) return toInteger(fromMeta);

    const fromState = $('[itemprop="reviewCount"]').first().text().trim();
    return toInteger(fromState);
}

/** "<area> Lawyer at <place>" — the headline area shown for this lawyer. */
function extractPracticeAreaFromHeader($: cheerio.CheerioAPI): string[] | null {
    const text = $('body').text().replace(/\s+/g, ' ');
    const match = text.match(/([A-Z][A-Za-z&,'\- ]{2,40}?)\s+Lawyer\s+at\s/);
    if (!match) return null;

    const area = match[1].replace(/\s+/g, ' ').trim();
    if (!area || area.length > 45) return null;
    return [area];
}

function extractFirmFromProfile(
    $: cheerio.CheerioAPI,
    lawyerName?: string | null,
): string | undefined {
    // 1. The page embeds the lawyer's firm record alongside its state code.
    const decoded = decodeEntities($.html());
    for (const match of decoded.matchAll(/"name":"([^"]{3,90})","state_code":"([A-Z]{2})"/g)) {
        const candidate = cleanFirmName(match[1]);
        if (candidate && isPlausibleFirmName(candidate, lawyerName)) return candidate;
    }

    // 2. The profile summary reads "… at <firm> in <place>".
    const summary = [
        $('meta[name="description"]').attr('content'),
        $('meta[property="og:description"]').attr('content'),
    ]
        .filter(Boolean)
        .join(' ');
    const phrase = summary.match(/\bat\s+([A-Z][^,.]{2,70}?)\s+in\s+[A-Z]/);
    if (phrase) {
        const candidate = cleanFirmName(phrase[1]);
        if (candidate && isPlausibleFirmName(candidate, lawyerName)) return candidate;
    }

    // 3. Marked-up firm elements.
    const selectors = [
        '[class*="firm-name"]',
        '[class*="company-name"]',
        '[itemprop="worksFor"]',
        '.attorney-firm',
        '.profile-firm',
    ];

    for (const selector of selectors) {
        const text = cleanFirmName($(selector).first().text());
        if (text && isPlausibleFirmName(text, lawyerName)) return text;
    }

    return undefined;
}

function cleanFirmName(value: string | undefined): string | undefined {
    if (!value) return undefined;
    // Embedded records are JSON-escaped: \u0026 is an ampersand in a firm name.
    const text = decodeEntities(value)
        .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)))
        .replace(/\s+/g, ' ')
        .trim();
    return text || undefined;
}

/** Reject anything that is not credibly a firm: the lawyer's own name, URLs, locations. */
function isPlausibleFirmName(name: string, lawyerName?: string | null): boolean {
    if (name.length < 3 || name.length > 90) return false;
    if (/https?:|@|\/|\.com/i.test(name)) return false;
    if (!/[A-Za-z]{3}/.test(name)) return false;
    if (lawyerName && name.toLowerCase().includes(lawyerName.toLowerCase())) return false;
    return true;
}

function decodeEntities(value: string): string {
    return value
        .replace(/&quot;/g, '"')
        .replace(/&#0?39;|&apos;|&rsquo;/g, "'")
        .replace(/&nbsp;/g, ' ')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&#x27;/g, "'")
        .replace(/&#x2F;/g, '/')
        .replace(/&#([0-9]{2,5});/g, (_, code: string) => {
            try {
                return String.fromCodePoint(Number(code));
            } catch {
                return '';
            }
        })
        .replace(/&amp;/g, '&');
}

/** "Licensed for 14 years" / "15 years of experience". */
function extractYearsExperience($: cheerio.CheerioAPI): number | undefined {
    const text = $('body').text().replace(/\s+/g, ' ');
    const match =
        text.match(/Licensed\s+for\s+(\d{1,2})\s+years?/i) ||
        text.match(/(\d{1,2})\s*(?:years?|yrs?)\s*(?:of\s*)?(?:experience|practicing)/i);
    return match ? toInteger(match[1]) : undefined;
}

/** "Acquired: 1989" / "Licensed in Texas since 2009". */
function extractLicensedSince($: cheerio.CheerioAPI): number | undefined {
    const text = $('body').text().replace(/\s+/g, ' ');
    const acquired = text.match(/Acquired:\s*((?:19|20)\d{2})/i);
    if (acquired) return Number.parseInt(acquired[1], 10);

    const licensed = text.match(/Licensed\s+(?:in|since|by)[^.]{0,60}?((?:19|20)\d{2})/i);
    return licensed ? Number.parseInt(licensed[1], 10) : undefined;
}

function extractImage($: cheerio.CheerioAPI): string | undefined {
    const ogImage = $('meta[property="og:image"]').attr('content');
    if (ogImage) return ogImage;

    return (
        $("img.attorney-photo, [class*='attorney-photo'], [class*='profile-photo']").first().attr('src') ||
        undefined
    );
}

function extractLocationFromProfile($: cheerio.CheerioAPI): { city?: string; state?: string } {
    const metaLocation = $('meta[property="og:description"]').attr('content') || '';
    const locationMatch = metaLocation.match(/([A-Za-z\s]+),\s*([A-Z]{2})/);

    const address = $('[itemprop="address"], [class*="address"], [class*="location"]').first().text().trim();
    const addressMatch = address.match(/([A-Za-z\s]+),\s*([A-Z]{2})/);

    const match = locationMatch || addressMatch;

    return {
        city: match ? match[1].trim() : undefined,
        state: match ? match[2] : undefined,
    };
}

// ── Small helpers ───────────────────────────────────────────────────────────

function asObject(value: unknown): JsonObject | null {
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as JsonObject) : null;
}

function asArray(value: unknown): unknown[] {
    if (value === undefined || value === null) return [];
    return Array.isArray(value) ? value : [value];
}

function asString(value: unknown): string | undefined {
    if (typeof value === 'string' && value.trim()) return value.trim();
    const record = asObject(value);
    if (record) return asString(record.name) ?? asString(record['@id']);
    return undefined;
}

/** Strings, or entries shaped as `{ name }` / `{ url }`. */
function asStringArray(value: unknown): string[] {
    const out: string[] = [];
    for (const item of asArray(value)) {
        if (typeof item === 'string') {
            if (item.trim()) out.push(item.trim());
            continue;
        }
        const record = asObject(item);
        if (!record) continue;
        const text = asString(record.name) ?? asString(record.url) ?? asString(record['@id']);
        if (text) out.push(text);
    }
    return out;
}

function asImageUrl(value: unknown): string | undefined {
    if (typeof value === 'string') return value;
    const record = asObject(value);
    return record ? asString(record.url) : undefined;
}

function toNumber(value: unknown): number | undefined {
    const parsed = typeof value === 'number' ? value : Number.parseFloat(String(value ?? ''));
    return Number.isFinite(parsed) ? parsed : undefined;
}

function toInteger(value: unknown): number | undefined {
    const parsed = typeof value === 'number' ? Math.trunc(value) : Number.parseInt(String(value ?? ''), 10);
    return Number.isFinite(parsed) ? parsed : undefined;
}

function yearOf(value: unknown): number | undefined {
    const match = String(value ?? '').match(/(?:19|20)\d{2}/);
    return match ? Number.parseInt(match[0], 10) : undefined;
}

function normalizeHttpUrl(raw: string): string | undefined {
    if (!/^https?:\/\//i.test(raw.trim())) return undefined;
    try {
        return new URL(raw.trim()).toString();
    } catch {
        return undefined;
    }
}

function hostOf(url: string): string {
    try {
        return new URL(url).host.replace(/^www\./i, '').toLowerCase();
    } catch {
        return '';
    }
}
