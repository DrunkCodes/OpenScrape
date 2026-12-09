/**
 * Page parsers ported from the proven LeadzKit HomeAdvisor/Angi scraper:
 * directory listing JSON-LD, fallback profile links, profile-page enrichment,
 * and record merges. No raw source payloads are ever attached to records.
 */
import * as cheerio from 'cheerio';
import type { ProRecord } from '../types.js';
import { absoluteUrl, extractProId } from './slugs.js';

function decodeEntities(s: string): string {
    return String(s || '')
        .replace(/&amp;/g, '&')
        .replace(/&apos;/g, "'")
        .replace(/&#39;/g, "'")
        .replace(/&quot;/g, '"')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&#x27;/g, "'")
        .trim();
}

function parseJsonLdBlocks(html: string): unknown[] {
    const out: unknown[] = [];
    const re = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
    let m: RegExpExecArray | null;
    while ((m = re.exec(html))) {
        try {
            out.push(JSON.parse(m[1]));
        } catch {
            /* ignore */
        }
    }
    return out;
}

function isBusinessType(t: unknown): boolean {
    const types = Array.isArray(t) ? t : [t];
    return types.some(
        (x) =>
            typeof x === 'string' &&
            /LocalBusiness|HomeAndConstructionBusiness|Organization|ProfessionalService/i.test(x),
    );
}

function fromBusinessJson(
    item: Record<string, unknown>,
    meta: { category?: string; location?: string },
): ProRecord | null {
    const name = decodeEntities(String(item.name || ''));
    if (!name || name.length < 2) return null;
    // skip generic titles
    if (/^top \d+ best/i.test(name) || /find pros|angi|homeadvisor/i.test(name)) return null;

    let profileUrl = absoluteUrl(String(item.url || ''));
    if (!profileUrl || !/companylist|rated\./i.test(profileUrl)) {
        // may still be valid business without url
        if (!profileUrl) return null;
    }

    const addr = (item.address || {}) as Record<string, unknown>;
    const street = decodeEntities(String(addr.streetAddress || ''));
    const city = decodeEntities(String(addr.addressLocality || ''));
    const state = decodeEntities(String(addr.addressRegion || ''));
    const zipCode = decodeEntities(String(addr.postalCode || ''));
    const locationParts = [street, city, state, zipCode].filter(Boolean);
    const areaServed = decodeEntities(String(item.areaServed || meta.location || ''));

    let rating: number | undefined;
    let reviewCount: number | undefined;
    const agg = item.aggregateRating as Record<string, unknown> | undefined;
    if (agg) {
        const rv = Number(agg.ratingValue);
        if (Number.isFinite(rv)) rating = rv;
        const rc = Number(agg.reviewCount ?? agg.ratingCount);
        if (Number.isFinite(rc)) reviewCount = rc;
    }

    const phone = item.telephone ? String(item.telephone) : undefined;
    const website =
        item.sameAs && typeof item.sameAs === 'string'
            ? item.sameAs
            : typeof item.sameAs === 'object' && Array.isArray(item.sameAs)
                ? String(item.sameAs[0] || '')
                : undefined;

    const imageUrl =
        typeof item.image === 'string'
            ? item.image
            : item.image && typeof item.image === 'object'
                ? String((item.image as Record<string, unknown>).url || '')
                : undefined;

    const review = item.review as Record<string, unknown> | Array<Record<string, unknown>> | undefined;
    let description: string | undefined;
    if (review) {
        const r = Array.isArray(review) ? review[0] : review;
        if (r?.reviewBody) description = decodeEntities(String(r.reviewBody)).slice(0, 500);
    }

    return {
        type: 'pro',
        featureType: 'search',
        platform: 'homeadvisor',
        name,
        profileUrl,
        phone,
        website: website || undefined,
        street: street || undefined,
        city: city || undefined,
        state: state || undefined,
        zipCode: zipCode || undefined,
        location: locationParts.join(', ') || areaServed || undefined,
        areaServed: areaServed || undefined,
        category: meta.category,
        rating,
        reviewCount,
        description,
        imageUrl: imageUrl || undefined,
        searchCategory: meta.category,
        searchLocation: meta.location,
        leadDetails: false,
        scrapedAt: new Date().toISOString(),
        proId: extractProId(profileUrl),
    };
}

/** Parse directory listing HTML → pro records */
export function parseDirectoryListing(
    html: string,
    meta: { category?: string; location?: string },
): ProRecord[] {
    const byUrl = new Map<string, ProRecord>();
    const blocks = parseJsonLdBlocks(html);

    for (const block of blocks) {
        if (!block || typeof block !== 'object') continue;
        const j = block as Record<string, unknown>;

        // SearchResultsPage.mainEntity.ItemList
        if (j['@type'] === 'SearchResultsPage' && j.mainEntity) {
            const me = j.mainEntity as Record<string, unknown>;
            const elements = (me.itemListElement || []) as Array<Record<string, unknown>>;
            for (const el of elements) {
                const item = (el.item || el) as Record<string, unknown>;
                if (!isBusinessType(item['@type']) && !item.name) continue;
                const rec = fromBusinessJson(item, meta);
                if (rec) byUrl.set(rec.profileUrl, rec);
            }
        }

        // Standalone ItemList of LocalBusiness (top 10)
        if (j['@type'] === 'ItemList' && Array.isArray(j.itemListElement)) {
            for (const el of j.itemListElement as Array<Record<string, unknown>>) {
                const item = (el.item || el) as Record<string, unknown>;
                if (!item.name) continue;
                const rec = fromBusinessJson(item, meta);
                if (!rec) continue;
                const existing = byUrl.get(rec.profileUrl);
                if (existing) {
                    // merge
                    if (!existing.description && rec.description) existing.description = rec.description;
                    if (!existing.street && rec.street) {
                        existing.street = rec.street;
                        existing.city = rec.city;
                        existing.state = rec.state;
                        existing.zipCode = rec.zipCode;
                        existing.location = rec.location;
                    }
                } else {
                    byUrl.set(rec.profileUrl, rec);
                }
            }
        }
    }

    // Fallback: profile links in HTML
    const $ = cheerio.load(html);
    $('a[href*="-reviews-"]').each((_, el) => {
        const href = absoluteUrl($(el).attr('href') || '');
        if (!/-reviews-(?:\d+|1)\.htm/i.test(href)) return;
        if (byUrl.has(href)) return;
        let name = $(el).text().replace(/\s+/g, ' ').trim();
        if (!name || name.length < 2) {
            const parent = $(el).closest('div, li, article, section');
            name = parent.find('h2, h3, [class*="name"], [class*="Name"]').first().text().replace(/\s+/g, ' ').trim();
        }
        if (!name || name.length < 2 || name.length > 120) {
            // last segment of URL
            const slug = href.match(/\/([^/]+)-reviews-/i)?.[1] || '';
            name = decodeEntities(slug.replace(/-/g, ' '));
        }
        if (!name || /find pros|angi/i.test(name)) return;
        byUrl.set(href, {
            type: 'pro',
            featureType: 'search',
            platform: 'homeadvisor',
            name: titleCaseWords(name),
            profileUrl: href,
            category: meta.category,
            searchCategory: meta.category,
            searchLocation: meta.location,
            leadDetails: false,
            scrapedAt: new Date().toISOString(),
            proId: extractProId(href),
        });
    });

    return [...byUrl.values()];
}

function titleCaseWords(s: string): string {
    return s
        .split(/\s+/)
        .map((w) => (w.length <= 2 ? w : w.charAt(0).toUpperCase() + w.slice(1)))
        .join(' ');
}

/** Parse the general city directory page */
export function parseCityDirectory(
    html: string,
    meta: { category?: string; location?: string },
): ProRecord[] {
    const $ = cheerio.load(html);
    const byUrl = new Map<string, ProRecord>();

    $('a[href*="/rated."]').each((_, el) => {
        let href = $(el).attr('href') || '';
        if (!/\/rated\.[^/]+\.\d+\.html/i.test(href)) return;
        if (href.includes('#')) href = href.split('#')[0];
        const profileUrl = absoluteUrl(href, 'https://www.homeadvisor.com');
        if (byUrl.has(profileUrl)) return;
        const name = $(el).text().replace(/\s+/g, ' ').trim();
        if (!name || name.length < 2 || /full review/i.test(name)) return;
        const id = profileUrl.match(/\.(\d+)\.html$/)?.[1];
        byUrl.set(profileUrl, {
            type: 'pro',
            featureType: 'search',
            platform: 'homeadvisor',
            name,
            profileUrl,
            category: meta.category || 'general-contractors',
            searchCategory: meta.category || 'general-contractors',
            searchLocation: meta.location,
            leadDetails: false,
            scrapedAt: new Date().toISOString(),
            proId: id,
        });
    });

    return [...byUrl.values()];
}

/** Enrich from a profile page HTML */
export function parseProfilePage(html: string, base: ProRecord): Partial<ProRecord> {
    const out: Partial<ProRecord> = { leadDetails: true };
    const blocks = parseJsonLdBlocks(html);

    for (const block of blocks) {
        if (!block || typeof block !== 'object') continue;
        const j = block as Record<string, unknown>;
        if (isBusinessType(j['@type'])) {
            if (j.name) out.name = decodeEntities(String(j.name));
            const addr = (j.address || {}) as Record<string, unknown>;
            if (addr.streetAddress) out.street = decodeEntities(String(addr.streetAddress));
            if (addr.addressLocality) out.city = decodeEntities(String(addr.addressLocality));
            if (addr.addressRegion) out.state = decodeEntities(String(addr.addressRegion));
            if (addr.postalCode) out.zipCode = decodeEntities(String(addr.postalCode));
            if (j.telephone) out.phone = String(j.telephone);
            if (typeof j.image === 'string') out.imageUrl = j.image;
            const agg = j.aggregateRating as Record<string, unknown> | undefined;
            if (agg) {
                const rv = Number(agg.ratingValue);
                if (Number.isFinite(rv)) out.rating = rv;
                const rc = Number(agg.reviewCount ?? agg.ratingCount);
                if (Number.isFinite(rc)) out.reviewCount = rc;
            }
        }
    }

    // Meta description often contains a street fragment
    const metaDesc =
        html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)/i)?.[1] ||
        html.match(/content=["']([^"']+)["'][^>]+name=["']description["']/i)?.[1] ||
        '';
    const streetFromMeta = metaDesc.match(/\bat\s+(\d+[^,]+?)(?:\s+from|\s*,)/i);
    if (streetFromMeta && !out.street) {
        out.street = decodeEntities(streetFromMeta[1]).trim();
    }

    // Visible phone patterns (only keep one clear NANP number)
    if (!out.phone) {
        const phones = html.match(/\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}/g) || [];
        const uniq = [...new Set(phones.map((p) => p.replace(/[^\d]/g, '')))];
        for (const digits of uniq) {
            // NANP: area code and exchange must start with 2-9
            if (digits.length === 10 && /^[2-9]\d{2}[2-9]\d{6}$/.test(digits)) {
                out.phone = `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
                break;
            }
        }
    }

    // aggregateRating elsewhere
    if (out.rating == null) {
        const m = html.match(/"aggregateRating"\s*:\s*\{[^}]*"ratingValue"\s*:\s*"?([\d.]+)"?[^}]*"reviewCount"\s*:\s*"?(\d+)"?/);
        if (m) {
            out.rating = Number(m[1]);
            out.reviewCount = Number(m[2]);
        }
    }

    // Rebuild location
    const street = out.street ?? base.street;
    const city = out.city ?? base.city;
    const state = out.state ?? base.state;
    const zip = out.zipCode ?? base.zipCode;
    const parts = [street, city, state, zip].filter(Boolean);
    if (parts.length) out.location = parts.join(', ');

    // Badges
    if (/background\s*check/i.test(html)) out.backgroundChecked = true;
    if (/\blicensed\b/i.test(html) && !/unlicensed/i.test(html)) out.licensed = true;
    if (/\binsured\b/i.test(html)) out.insured = true;

    return out;
}

export function mergePro(base: ProRecord, extra: Partial<ProRecord>): ProRecord {
    const out = { ...base };
    for (const [k, v] of Object.entries(extra)) {
        if (v == null || v === '') continue;
        const key = k as keyof ProRecord;
        if (out[key] == null || out[key] === '' || key === 'leadDetails' || key === 'rating' || key === 'reviewCount') {
            (out as Record<string, unknown>)[k] = v;
        }
    }
    out.leadDetails = true;
    out.scrapedAt = new Date().toISOString();
    return out;
}

/** Merge website discovery results into a record. */
export function mergeWebsiteDiscovery(rec: ProRecord, en: import('./websiteDiscovery.js').WebsiteDiscoveryResult): ProRecord {
    const out: ProRecord = { ...rec, leadDetails: true };
    if (en.website) out.website = en.website;
    if (en.websiteDomain) out.websiteDomain = en.websiteDomain;
    if (en.websiteConfidence) out.websiteConfidence = en.websiteConfidence;
    if (en.websiteScore != null) out.websiteScore = en.websiteScore;
    if (en.emails?.length) out.email = en.emails[0];
    if (en.emails?.length) out.emails = en.emails;
    if (en.phones?.length && !out.phone) out.phone = en.phones[0];
    if (en.phones?.length) out.phones = en.phones;
    const socials = Object.entries(en.socialMedia || {}).filter(([, v]) => v) as Array<[string, string]>;
    if (socials.length) out.socials = Object.fromEntries(socials);
    const fb = en.socialMedia?.facebook;
    const ig = en.socialMedia?.instagram;
    const li = en.socialMedia?.linkedin;
    if (fb) out.facebookUrl = fb;
    if (ig) out.instagramUrl = ig;
    if (li) out.linkedinUrl = li;
    out.scrapedAt = new Date().toISOString();
    return out;
}
