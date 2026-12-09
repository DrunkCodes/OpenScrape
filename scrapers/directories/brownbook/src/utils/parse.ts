/**
 * Brownbook mappers: directory rows and company profiles into dataset rows.
 *
 * Everything is add-only — a field that cannot be found is simply left out of
 * the patch, and the caller merges it onto the row it already has.
 */

import type { BusinessRecord, ReviewItem } from '../types.js';
import type { DirectoryRow } from './brownbookClient.js';
import { businessUrl, slugify } from './urls.js';

function clean(s: unknown): string {
    return String(s ?? '').replace(/\s+/g, ' ').trim();
}

function str(v: unknown): string | undefined {
    const s = clean(v);
    if (!s || s.toLowerCase() === 'null' || s === '-' || s.toLowerCase() === 'n/a') return undefined;
    return s;
}

function num(v: unknown): number | undefined {
    const n = typeof v === 'number' ? v : Number(String(v ?? '').trim());
    return Number.isFinite(n) && n !== 0 ? n : undefined;
}

function bool(v: unknown): boolean | undefined {
    if (v === true || v === 1 || v === '1') return true;
    if (v === false || v === 0 || v === '0') return false;
    return undefined;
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
    country?: string;
    taskIndex?: number;
    taskLabel?: string;
}

/** Profile slug for a row: the stored link, else a slug of the name. */
function slugFor(row: DirectoryRow): string {
    const link = str(row.link)?.replace(/^\/+/, '');
    if (link) return link;
    const short = str(row.short_name);
    if (short) return short;
    return slugify(str(row.name) || 'business');
}

function idOf(row: DirectoryRow): string | undefined {
    const id = row.id ?? row.legacyBusinessId;
    if (id === null || id === undefined || id === '') return undefined;
    return String(id);
}

/** True when a URL belongs to a social network (never a business website). */
function isSocialWebsite(url: string): boolean {
    try {
        const host = new URL(url).hostname.replace(/^www\./i, '').toLowerCase();
        return ['facebook.com', 'instagram.com', 'linkedin.com', 'twitter.com', 'x.com', 'youtube.com', 'tiktok.com', 'pinterest.com'].some(
            (s) => host === s || host.endsWith(`.${s}`),
        );
    } catch {
        return false;
    }
}

function websiteFor(row: DirectoryRow): string | undefined {
    for (const key of ['website', 'display_website', 'blog'] as const) {
        const raw = str(row[key]);
        if (!raw) continue;
        const withProto = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
        try {
            const u = new URL(withProto);
            if (!u.hostname.includes('.')) continue;
            const stripped = `${u.origin}${u.pathname}`.replace(/[?#].*$/, '').replace(/\/+$/, '');
            if (!stripped || isSocialWebsite(stripped)) continue;
            return stripped;
        } catch {
            continue;
        }
    }
    return undefined;
}

/** Coordinates from the many shapes the directory uses. */
function coordsOf(row: DirectoryRow): { lat?: number; lng?: number } {
    const raw = row.lat_lng ?? row.latlng;
    if (typeof raw === 'string' && raw.includes(',')) {
        const [a, b] = raw.split(',').map((p) => Number(p.trim()));
        if (Number.isFinite(a) && Number.isFinite(b) && (a !== 0 || b !== 0)) return { lat: a, lng: b };
    }
    if (raw && typeof raw === 'object') {
        const o = raw as Record<string, unknown>;
        const lat = num(o.lat ?? o.latitude);
        const lng = num(o.lng ?? o.lon ?? o.longitude);
        if (lat !== undefined && lng !== undefined) return { lat, lng };
    }
    const lat = num(row.latitude);
    const lng = num(row.longitude);
    if (lat !== undefined && lng !== undefined) return { lat, lng };
    return {};
}

function tagNames(v: unknown): string[] {
    if (!Array.isArray(v)) return [];
    return v
        .map((t) => (typeof t === 'object' && t !== null ? str((t as Record<string, unknown>).name) : str(t)))
        .filter((s): s is string => Boolean(s));
}

function socialsOf(row: DirectoryRow): { socials?: string[]; instagram?: string; facebook?: string; linkedin?: string; twitter?: string } {
    const out: string[] = [];
    const push = (v: unknown) => {
        const s = str(v);
        if (!s) return;
        const withProto = /^https?:\/\//i.test(s) ? s : `https://${s}`;
        try {
            const u = new URL(withProto);
            if (u.hostname.includes('.')) out.push(`${u.origin}${u.pathname}`.replace(/\/+$/, ''));
        } catch {
            /* ignore */
        }
    };
    push(row.facebook);
    push(row.instagram);
    push(row.linkedin);
    push(row.twitter);
    push(row.tiktok);
    const socials = [...new Set(out)].slice(0, 8);
    if (!socials.length) return {};
    const has = (host: string) => socials.find((u) => {
        try {
            const h = new URL(u).hostname.replace(/^www\./i, '').toLowerCase();
            return h === host || h.endsWith(`.${host}`);
        } catch {
            return false;
        }
    });
    return {
        socials,
        instagram: has('instagram.com'),
        facebook: has('facebook.com'),
        linkedin: has('linkedin.com'),
        twitter: has('twitter.com') ?? has('x.com'),
    };
}

function logoOf(row: DirectoryRow): string | undefined {
    for (const key of ['logo_cdn', 'logo_url', 'logo_webp', 'logo'] as const) {
        const s = str(row[key]);
        if (s && /^https?:\/\//i.test(s)) return s;
    }
    return undefined;
}

/** Street from the address fields (the free-text `address` wins). */
function streetOf(row: DirectoryRow): string | undefined {
    const lines = [row.address, row.address_line_1, row.address_line_2, row.address_line_3]
        .map((v) => clean(v))
        .filter(Boolean);
    if (!lines.length) return undefined;
    return lines.join(', ');
}

function locationOf(parts: { street?: string; city?: string; state?: string; zipCode?: string }): string | undefined {
    const joined = [parts.street, parts.city, parts.state, parts.zipCode].filter(Boolean).join(', ');
    return joined || undefined;
}

/** Map one directory row to a fast-card dataset row. */
export function mapSearchRow(row: DirectoryRow, meta: ListingMeta, featureType: 'search' | 'scrape_by_url'): BusinessRecord | null {
    const name = str(row.name);
    const id = idOf(row);
    if (!name || name.length < 2) return null;
    const slug = slugFor(row);
    const profileUrl = id ? businessUrl(id, slug) : '';
    if (!profileUrl) return null;

    const city = str(row.city);
    const state = str(row.state);
    const street = streetOf(row);
    const zipCode = str(row.zip_code);
    const countryCode = str(row.country_code)?.toUpperCase();
    const { lat, lng } = coordsOf(row);
    const website = websiteFor(row);
    const social = socialsOf(row);
    const categories = tagNames(row.tags);
    const rating = num(row.rating);
    const claimed = bool(row.claimed);

    const record: BusinessRecord = {
        type: 'business',
        platform: 'brownbook',
        featureType,
        name,
        profileUrl,
        profileId: id,
        category: str(row.naics_title) ?? str(row.category) ?? categories[0],
        categories: categories.length ? categories : undefined,
        description: str(row.description),
        phone: formatPhone(str(row.phone)),
        mobile: formatPhone(str(row.mobile)),
        fax: formatPhone(str(row.fax)),
        email: str(row.email),
        website,
        ...social,
        street,
        city,
        state,
        zipCode,
        country: countryCode,
        lat,
        lng,
        rating,
        reviewCount: num(row.comments_count),
        logoUrl: logoOf(row),
        claimed: claimed ?? undefined,
        yearEstablished: str(row.year_established),
        source: featureType === 'search' ? 'directory' : 'url',
        detailsFetched: false,
        leadDetails: false,
        searchKeyword: meta.keyword,
        searchLocation: meta.location,
        searchCountry: meta.country,
        searchTaskIndex: meta.taskIndex,
        searchTaskLabel: meta.taskLabel,
        scrapedAt: new Date().toISOString(),
    };
    record.location = locationOf(record);
    return record;
}

/** Merge a full company profile onto a row — fields are only added. */
export function mapDetail(detail: DirectoryRow): Partial<BusinessRecord> {
    const out: Partial<BusinessRecord> = {};
    const assign = <K extends keyof BusinessRecord>(key: K, value: BusinessRecord[K] | undefined) => {
        if (value !== undefined && value !== '' && !(Array.isArray(value) && !value.length)) {
            out[key] = value;
        }
    };

    assign('description', str(detail.description));
    assign('phone', formatPhone(str(detail.phone)));
    assign('mobile', formatPhone(str(detail.mobile)));
    assign('fax', formatPhone(str(detail.fax)));
    assign('email', str(detail.email));
    assign('website', websiteFor(detail));
    assign('street', streetOf(detail));
    assign('city', str(detail.city));
    assign('state', str(detail.state));
    assign('zipCode', str(detail.zip_code));
    const cc = str(detail.country_code)?.toUpperCase();
    assign('country', cc);
    const { lat, lng } = coordsOf(detail);
    assign('lat', lat);
    assign('lng', lng);
    assign('rating', num(detail.rating));
    assign('reviewCount', num(detail.comments_count));
    assign('logoUrl', logoOf(detail));
    assign('claimed', bool(detail.claimed) ?? undefined);
    assign('yearEstablished', str(detail.year_established));

    // Rich category path: industry breadcrumb first, then directory tags.
    const breadcrumb = str(detail.naics_category_breadcrumb);
    const crumbParts = breadcrumb ? breadcrumb.split('>').map((p) => p.trim()).filter(Boolean) : [];
    const tags = tagNames(detail.tags);
    const itags = tagNames(detail.itags);
    const merged = [...new Set([...crumbParts, ...tags, ...itags])];
    if (merged.length) {
        out.categories = merged;
        if (!out.category) out.category = str(detail.naics_title) ?? tags[0] ?? crumbParts[crumbParts.length - 1];
    } else {
        assign('category', str(detail.category));
    }

    // Business hours come in several shapes; keep a readable one-liner.
    const hours = detail.business_hours;
    if (Array.isArray(hours) && hours.length) {
        const text = hours
            .map((h) => {
                if (typeof h === 'string') return h;
                if (h && typeof h === 'object') {
                    const o = h as Record<string, unknown>;
                    const day = str(o.day ?? o.weekday);
                    const time = str(o.hours ?? o.time ?? o.open);
                    return [day, time].filter(Boolean).join(' ');
                }
                return '';
            })
            .filter(Boolean)
            .join('; ');
        if (text) out.businessHours = text.slice(0, 500);
    } else if (typeof hours === 'string' && clean(hours)) {
        out.businessHours = clean(hours).slice(0, 500);
    }

    // Extra contact points the profile carries beyond the headline fields.
    const extraEmails = (Array.isArray(detail.additional_emails) ? detail.additional_emails : [])
        .map((e) => (typeof e === 'object' && e !== null ? str((e as Record<string, unknown>).name ?? (e as Record<string, unknown>).email) : str(e)))
        .filter((s): s is string => Boolean(s))
        .filter((s) => s.includes('@'));
    const extraSites = (Array.isArray(detail.additional_websites) ? detail.additional_websites : [])
        .map((w) => (typeof w === 'object' && w !== null ? str((w as Record<string, unknown>).name ?? (w as Record<string, unknown>).url) : str(w)))
        .filter((s): s is string => Boolean(s));
    const extraPhones = (Array.isArray(detail.additional_phones) ? detail.additional_phones : [])
        .map((p) => formatPhone(typeof p === 'object' && p !== null ? str((p as Record<string, unknown>).name ?? (p as Record<string, unknown>).phone) : str(p)))
        .filter((s): s is string => Boolean(s));
    if (extraEmails.length && !out.email) out.email = extraEmails[0];
    if (extraSites.length && !out.website) {
        const first = extraSites.find((s) => !isSocialWebsite(/^https?:\/\//i.test(s) ? s : `https://${s}`));
        if (first) out.website = first;
    }
    if (extraPhones.length && !out.phone) out.phone = extraPhones[0];

    const social = socialsOf(detail);
    Object.assign(out, social);

    const parts = [out.street, out.city, out.state, out.zipCode].filter(Boolean);
    if (parts.length) out.location = parts.join(', ');

    return out;
}

/** Map public review rows onto the shared review shape (tolerant fields). */
export function mapComments(rows: DirectoryRow[]): ReviewItem[] {
    return rows.slice(0, 20).map((r) => ({
        author: str(r.author ?? r.user_name ?? r.name ?? (r.user as Record<string, unknown> | undefined)?.name),
        date: str(r.date ?? r.created_at ?? r.createdAt),
        rating: num(r.rating ?? r.stars ?? r.score),
        text: str(r.text ?? r.body ?? r.comment ?? r.message)?.slice(0, 2000),
    }));
}

/** Merge a patch onto a row — only non-empty values overwrite, nothing is removed. */
export function mergeRecord(base: BusinessRecord, extra: Partial<BusinessRecord>): BusinessRecord {
    const out = { ...base } as BusinessRecord & Record<string, unknown>;
    for (const [key, value] of Object.entries(extra)) {
        if (value == null || value === '') continue;
        if (Array.isArray(value) && !value.length) continue;
        out[key] = value;
    }
    out.scrapedAt = new Date().toISOString();
    return out as BusinessRecord;
}
