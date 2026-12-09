import * as cheerio from 'cheerio';
import type {
    BoardCertification,
    OfficeLocation,
    ProviderRecord,
} from '../types.js';

const BASE_URL = 'https://www.healthgrades.com';

/** US 10-digit phone as (XXX) XXX-XXXX. Returns undefined if not 10/11 digits. */
export function formatUsPhone(raw?: string | null): string | undefined {
    if (!raw) return undefined;
    const d = String(raw).replace(/\D/g, '');
    const ten = d.length === 11 && d.startsWith('1') ? d.slice(1) : d;
    if (ten.length !== 10) return undefined;
    return `(${ten.slice(0, 3)}) ${ten.slice(3, 6)}-${ten.slice(6)}`;
}

export function phoneDigits(raw?: string | null): string | undefined {
    if (!raw) return undefined;
    const d = String(raw).replace(/\D/g, '');
    const ten = d.length === 11 && d.startsWith('1') ? d.slice(1) : d;
    return ten.length === 10 ? ten : undefined;
}

/** Primary first, then extras, de-duped by 10-digit form. Caps extras. */
export function uniquePhones(
    primary?: string | null,
    extras: Array<string | null | undefined> = [],
    max = 3,
): string[] {
    const out: string[] = [];
    const seen = new Set<string>();
    for (const raw of [primary, ...extras]) {
        const formatted = formatUsPhone(raw);
        const dig = phoneDigits(raw);
        if (!formatted || !dig || seen.has(dig)) continue;
        seen.add(dig);
        out.push(formatted);
        if (out.length >= max) break;
    }
    return out;
}

/** Derive a provider name from its profile slug. Strips anchor fragments and
 *  the trailing random identifier the platform appends to profile slugs. */
export function slugNameFromUrl(profileUrl: string): { nameSlug: string; name: string } {
    const cleanPath = profileUrl.split('#')[0];
    const nameSlug = cleanPath.split('/').pop() || '';
    let name = nameSlug
        .replace(/^dr-/, 'Dr. ')
        // Trailing random id (contains a digit) — real suffixes like "md" don't
        .replace(/-[a-z0-9]*[0-9][a-z0-9]*$/i, '')
        // …and the all-letter variant of the same id ("kim-xyltvpd"). Name
        // parts contain vowels and real suffixes are short, so a longer
        // consonant-only tail is an id, not part of the name.
        .replace(/-[bcdfghjklmnpqrstvwxyz]{4,}$/i, '')
        .replace(/-/g, ' ')
        .replace(/\bMd$|\bDo$|\bDpm$|\bDds$|\bDmd$|\bPa$|\bNp$/i, '')
        .replace(/\b\w/g, (c) => c.toUpperCase())
        .trim();
    return { nameSlug, name: name || nameSlug };
}

/** Build a complete empty record so every field is always present in output. */
export function emptyProviderRecord(featureType: ProviderRecord['featureType']): ProviderRecord {
    return {
        featureType,
        providerId: null,
        providerUrl: null,
        name: null,
        nameSlug: null,
        prefix: null,
        suffix: null,
        specialty: null,
        subspecialties: [],
        gender: null,
        npiNumber: null,
        yearsExperience: null,
        languages: [],
        boardCertifications: [],
        hospitalAffiliations: [],
        insurancePlans: [],
        conditionsTreated: [],
        proceduresPerformed: [],
        telehealthAvailable: null,
        acceptingNewPatients: null,
        awards: [],
        overallRating: null,
        reviewCount: null,
        location: null,
        locations: [],
        phone: null,
        phones: [],
        fax: null,
        website: null,
        email: null,
        emails: [],
        socials: [],
        linkedinUrl: null,
        facebookUrl: null,
        instagramUrl: null,
        twitterUrl: null,
        leadDetailsComplete: null,
        searchQuery: null,
        searchLocation: null,
        searchTaskIndex: null,
        searchTaskLabel: null,
        position: null,
        scrapedAt: new Date().toISOString(),
    };
}

export interface SearchParseResult {
    providers: ProviderRecord[];
    /** Provider profile URLs found on the same page (single-parse byproduct). */
    providerUrls: string[];
    totalPages?: number;
}

export function parseSearchResults(html: string, query: string, location?: string): SearchParseResult {
    const $ = cheerio.load(html);
    const providers: ProviderRecord[] = [];
    const providerUrls: string[] = [];
    const scrapedAt = new Date().toISOString();

    // Collect profile URLs from the same parsed document (no second full parse).
    // Anchor fragments (#Ratings, #Locations) are stripped so each doctor is
    // collected once and derived names stay clean.
    $('a[href*="/providers/"], a[href*="/physician/"]').each((_i, el) => {
        const href = ($(el).attr('href') || '').split('#')[0];
        if ((href.includes('/providers/') || href.includes('/physician/')) && href.split('/').pop() && !providerUrls.includes(href)) {
            providerUrls.push(href.startsWith('http') ? href : `${BASE_URL}${href}`);
        }
    });

    // Try embedded structured data first
    const nextData = $('script#__NEXT_DATA__').html();
    if (nextData) {
        try {
            const data = JSON.parse(nextData);
            const results = findSearchResults(data);
            if (results) {
                for (const r of results) {
                    const p = mapSearchResult(r, query, location, scrapedAt);
                    if (p) providers.push(p);
                    if (providers.length >= 30) break;
                }
                return { providers, providerUrls, totalPages: providers.length > 20 ? 5 : 1 };
            }
        } catch {
            /* fall through to markup parsing */
        }
    }

    // Fallback: parse provider cards from the listing markup
    $('[data-test-target="provider-card"], [class*="provider-card"], [class*="result-item"]').each((_i, el) => {
        const card = $(el);
        const link = card.find('a[href*="/providers/"], a[href*="/physician/"]').first().attr('href') || '';
        const name = card.find('[class*="name"], h3, h2').first().text().trim();
        const cardLocation = card.find('[class*="location"], [class*="address"]').first().text().trim();
        const specialty = card.find('[class*="specialty"]').first().text().trim();
        const ratingText =
            card.find('[class*="rating"], [aria-label*="star"]').first().attr('aria-label') ||
            card.find('[class*="rating"]').first().text();
        const ratingMatch = ratingText.match(/([\d.]+)/);
        const reviewText = card.text();
        const reviewMatch = reviewText.match(/(\d+)\s*reviews?/i);

        if (name && link) {
            const nameSlug = link.split('/').pop() || '';
            const record = emptyProviderRecord('search');
            record.providerId = nameSlug || null;
            record.providerUrl = link.startsWith('http') ? link : `${BASE_URL}${link}`;
            record.name = name;
            record.nameSlug = nameSlug || null;
            record.specialty = specialty || null;
            record.overallRating = ratingMatch ? parseFloat(ratingMatch[1]) : null;
            record.reviewCount = reviewMatch ? parseInt(reviewMatch[1], 10) : null;
            record.location = cardLocation || null;
            record.searchQuery = query;
            record.searchLocation = location ?? null;
            record.scrapedAt = scrapedAt;
            providers.push(record);
        }
    });

    // Last resort: bare profile links
    if (providers.length === 0) {
        const seen = new Set<string>();
        for (const profileUrl of providerUrls) {
            const nameSlug = profileUrl.split('/').pop() || '';
            if (seen.has(nameSlug)) continue;
            const { name } = slugNameFromUrl(profileUrl);
            if (!name || name.length < 4) continue;
            if (/^\d/.test(name)) continue;
            if (name.includes('View') || name.includes('more')) continue;
            seen.add(nameSlug);
            const record = emptyProviderRecord('search');
            record.providerId = nameSlug || null;
            record.providerUrl = profileUrl;
            record.name = name;
            record.nameSlug = nameSlug || null;
            record.searchQuery = query;
            record.searchLocation = location ?? null;
            record.scrapedAt = scrapedAt;
            providers.push(record);
        }
    }

    return { providers, providerUrls, totalPages: providers.length > 20 ? 5 : 3 };
}

/** Walk embedded JSON for arrays of provider-like objects. */
function findSearchResults(data: unknown): Record<string, unknown>[] | null {
    const paths = [
        ['props', 'pageProps', 'searchResults', 'providers'],
        ['props', 'pageProps', 'providers'],
        ['props', 'pageProps', 'results'],
        ['props', 'searchResults', 'providers'],
        ['providers'],
        ['results'],
    ];
    for (const path of paths) {
        let current: unknown = data;
        for (const key of path) {
            if (current && typeof current === 'object' && key in (current as Record<string, unknown>)) {
                current = (current as Record<string, unknown>)[key];
            } else {
                current = null;
                break;
            }
        }
        if (Array.isArray(current) && current.length > 0) return current as Record<string, unknown>[];
    }
    return deepFindProviderArray(data, 0);
}

function deepFindProviderArray(node: unknown, depth: number): Record<string, unknown>[] | null {
    if (depth > 8 || node == null) return null;
    if (Array.isArray(node) && node.length > 0) {
        const first = node[0];
        if (first && typeof first === 'object') {
            const o = first as Record<string, unknown>;
            if (o.name || o.fullName || o.displayName || o.slug || o.profileUrl) {
                return node as Record<string, unknown>[];
            }
        }
    }
    if (typeof node === 'object') {
        for (const v of Object.values(node as Record<string, unknown>)) {
            const hit = deepFindProviderArray(v, depth + 1);
            if (hit) return hit;
        }
    }
    return null;
}

function mapSearchResult(
    r: Record<string, unknown>,
    query: string,
    location: string | undefined,
    scrapedAt: string,
): ProviderRecord | null {
    const name = r.name || r.fullName || r.displayName || null;
    if (!name) return null;
    const slug =
        (r.slug as string) ||
        (r.nameSlug as string) ||
        `${String(name).toLowerCase().replace(/\s+/g, '-')}-${Math.random().toString(36).slice(2, 6)}`;
    const record = emptyProviderRecord('search');
    record.providerId = String(slug);
    record.providerUrl = r.profileUrl ? String(r.profileUrl) : `${BASE_URL}/physician/${slug}`;
    record.name = String(name);
    record.nameSlug = String(slug);
    record.specialty = r.specialty ? String(r.specialty) : null;
    record.overallRating = typeof r.rating === 'number' ? r.rating : null;
    record.reviewCount = typeof r.reviewCount === 'number' ? r.reviewCount : null;
    record.location = r.location ? String(r.location) : null;
    record.acceptingNewPatients = r.acceptingNewPatients === true;
    record.searchQuery = query;
    record.searchLocation = location ?? null;
    record.scrapedAt = scrapedAt;
    return record;
}

export function parseProviderUrls(html: string): string[] {
    const $ = cheerio.load(html);
    const urls: string[] = [];
    $('a[href*="/providers/"], a[href*="/physician/"]').each((_i, el) => {
        const href = $(el).attr('href') || '';
        if ((href.includes('/providers/') || href.includes('/physician/')) && !urls.includes(href)) {
            urls.push(href.startsWith('http') ? href : `${BASE_URL}${href}`);
        }
    });
    return urls;
}

/** Length-capped email pattern — see `siteEnrich.ts` for why nothing here may
 *  use an unbounded repetition followed by a required literal. */
const EMAIL_IN_PAGE = /[a-zA-Z0-9._%+-]{1,64}@[a-zA-Z0-9-]{1,63}(?:\.[a-zA-Z0-9-]{1,63}){1,4}/g;

/** Extract a field from meta tags. */
function extractMeta($: cheerio.CheerioAPI, key: string): string | null {
    return $(`meta[name="${key}"], meta[property="${key}"]`).attr('content') || null;
}

export function parseProviderDetail(html: string, url: string): ProviderRecord {
    const $ = cheerio.load(html);
    const detail = emptyProviderRecord('provider');
    detail.providerUrl = url;
    detail.providerId = url.split('/').pop() || null;
    detail.nameSlug = url.split('/').pop() || null;

    detail.name = $('h1').first().text().trim() || $('meta[property="og:title"]').attr('content') || '';
    detail.specialty = $('[class*="specialty"], [data-testid*="specialty"]').first().text().trim() || null;
    detail.overallRating =
        parseFloat(
            $('[class*="rating"], [aria-label*="star"]').first().attr('aria-label')?.match(/([\d.]+)/)?.[1] || '',
        ) || null;
    detail.reviewCount =
        parseInt($('[class*="review-count"], [data-testid*="review"]').first().text().match(/(\d+)/)?.[1] || '', 10) || null;
    detail.npiNumber = extractMeta($, 'npi');
    detail.gender = extractMeta($, 'gender');
    const pageLanguages = $('[class*="language"]')
        .map((_i, el) => $(el).text().trim())
        .get()
        .filter(Boolean);
    if (pageLanguages.length) detail.languages = pageLanguages;
    detail.telehealthAvailable = html.includes('telehealth') || html.includes('Telehealth') || null;

    // Contact info — listed phone links are often unformatted digits.
    const telHref = $('a[href^="tel:"]').first().attr('href')?.replace(/^tel:/i, '') || '';
    const phoneText = $('[class*="phone"]').first().text().trim();
    const phone = formatUsPhone(telHref) || formatUsPhone(phoneText) || null;
    const website = $('a[href*="website"], a[data-testid*="website"]').first().attr('href') || null;
    if (phone) detail.phone = phone;
    if (website) detail.website = website;

    // Email from the page itself (never the platform's own domains).
    // The pattern caps every repetition and the scan is skipped when the page
    // has no '@' at all — an unbounded `[a-z]+@...` pattern is quadratic on
    // long unbroken token runs and would freeze the run on a big inline blob.
    const emails: string[] = [];
    if (html.includes('@')) {
        for (const match of html.matchAll(EMAIL_IN_PAGE)) {
            const candidate = match[0];
            if (
                candidate.includes('example.com') ||
                candidate.includes('healthgrades.com') ||
                candidate.includes('@sentry')
            ) {
                continue;
            }
            emails.push(candidate);
            if (emails.length >= 5) break;
        }
    }
    if (emails.length > 0) detail.email = emails[0];

    // Office locations
    const locations: OfficeLocation[] = [];
    $('[class*="location-card"], [data-testid*="location"]').each((_i, el) => {
        const card = $(el);
        const addr = card.find('[class*="address"]').first().text().trim();
        const locPhone = formatUsPhone(
            card.find('a[href^="tel:"]').first().attr('href')?.replace(/^tel:/i, '') ||
                card.find('[class*="phone"]').first().text().trim(),
        );
        if (addr) locations.push({ fullAddress: addr, phone: locPhone });
    });
    if (locations.length > 0) {
        detail.locations = locations;
        if (!detail.location && locations[0]?.fullAddress) detail.location = locations[0].fullAddress;
    }

    // Board certifications
    const certs: BoardCertification[] = [];
    $('[class*="certification"], [data-testid*="board"]').each((_i, el) => {
        const text = $(el).text().trim();
        if (text) certs.push({ board: text, specialty: text });
    });
    if (certs.length > 0) detail.boardCertifications = certs;

    // Hospital affiliations
    const hospitals: string[] = [];
    $('[class*="hospital"], [data-testid*="hospital"]').each((_i, el) => {
        const text = $(el).text().trim();
        if (text) hospitals.push(text);
    });
    if (hospitals.length > 0) detail.hospitalAffiliations = hospitals;

    // Insurance
    const insurance: string[] = [];
    $('[class*="insurance"], [data-testid*="insurance"]').each((_i, el) => {
        const text = $(el).text().trim();
        if (text && !/^choose plan/i.test(text) && text.length < 80) insurance.push(text);
    });
    if (insurance.length > 0) detail.insurancePlans = insurance;

    return detail;
}
