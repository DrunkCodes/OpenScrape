/**
 * Directory + profile parsers ported from the proven LeadzKit Psychology
 * Today implementation (JSON-LD ItemList first, HTML cards fallback).
 */
import * as cheerio from 'cheerio';
import type { TherapistRecord } from '../types.js';
import { absoluteUrl, extractProfileId, isProfileUrl } from './slugs.js';

function decode(s: string): string {
    return String(s || '')
        .replace(/&amp;/g, '&')
        .replace(/&apos;/g, "'")
        .replace(/&#39;/g, "'")
        .trim();
}

function formatPhone(raw?: string): string | undefined {
    if (!raw) return undefined;
    const d = raw.replace(/\D/g, '');
    const ten = d.length === 11 && d.startsWith('1') ? d.slice(1) : d;
    if (ten.length === 10) return `(${ten.slice(0, 3)}) ${ten.slice(3, 6)}-${ten.slice(6)}`;
    return raw.trim() || undefined;
}

export interface ListingMeta {
    category?: string;
    specialty?: string;
    location?: string;
    taskIndex?: number;
}

/** Parse a directory listing page (JSON-LD ItemList of Person, HTML fallback). */
export function parseListingHtml(html: string, meta: ListingMeta): TherapistRecord[] {
    const byUrl = new Map<string, TherapistRecord>();

    // JSON-LD SearchResultsPage → ItemList of Person
    const ldRe = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
    let m: RegExpExecArray | null;
    while ((m = ldRe.exec(html))) {
        try {
            const j = JSON.parse(m[1]);
            const list =
                j?.mainEntity?.itemListElement ||
                (j?.['@type'] === 'ItemList' ? j.itemListElement : null);
            if (!Array.isArray(list)) continue;
            for (const item of list) {
                const person = item?.item || item;
                if (!person?.name || !person?.url) continue;
                const profileUrl = absoluteUrl(String(person.url || person['@id'] || ''));
                if (!isProfileUrl(profileUrl) && !/\/\d{4,}/.test(profileUrl)) continue;
                const addr = person.workLocation?.address || person.address || {};
                const geo = person.workLocation?.geo || person.geo || {};
                const rec: TherapistRecord = {
                    type: 'therapist',
                    platform: 'psychologytoday',
                    featureType: 'search',
                    name: decode(String(person.name)),
                    profileUrl,
                    profileId: extractProfileId(profileUrl),
                    phone: formatPhone(person.telephone ? String(person.telephone) : undefined),
                    street: addr.streetAddress ? decode(String(addr.streetAddress)) : undefined,
                    city: addr.addressLocality ? decode(String(addr.addressLocality)) : undefined,
                    state: addr.addressRegion ? decode(String(addr.addressRegion)) : undefined,
                    zipCode: addr.postalCode ? String(addr.postalCode) : undefined,
                    lat: geo.latitude != null ? Number(geo.latitude) : undefined,
                    lng: geo.longitude != null ? Number(geo.longitude) : undefined,
                    category: meta.category,
                    specialty: meta.specialty || undefined,
                    searchSpecialty: meta.specialty,
                    searchLocation: meta.location,
                    searchTaskIndex: meta.taskIndex,
                    searchTaskLabel: [meta.category, meta.location].filter(Boolean).join(' | ') || undefined,
                    source: 'directory',
                    leadDetails: false,
                    scrapedAt: new Date().toISOString(),
                };
                const parts = [rec.street, rec.city, rec.state, rec.zipCode].filter(Boolean);
                if (parts.length) rec.location = parts.join(', ');
                byUrl.set(profileUrl, rec);
            }
        } catch {
            /* ignore malformed JSON-LD */
        }
    }

    // HTML cards fallback
    const $ = cheerio.load(html);
    $('.results-row, [data-x^="profile-result-"]').each((_, el) => {
        const row = $(el);
        const link =
            row.find('a[href*="/us/therapists/"], a[href*="/us/psychiatrists/"]').first().attr('href') ||
            '';
        const profileUrl = absoluteUrl(link.split('?')[0]);
        if (!profileUrl || byUrl.has(profileUrl)) {
            // still try to merge title from card
            if (profileUrl && byUrl.has(profileUrl)) {
                const existing = byUrl.get(profileUrl)!;
                const title = row.find('.profile-subtitle, .profile-title, h2 + div').first().text().trim();
                if (title && !existing.title) existing.title = title.slice(0, 120);
            }
            return;
        }
        if (!/\/\d{4,}/.test(profileUrl)) return;
        let name = row
            .find('a[href*="/therapists/"], a[href*="/psychiatrists/"] .profile-name, h2, a')
            .first()
            .text()
            .replace(/\s+/g, ' ')
            .trim();
        if (!name || name.length < 2) {
            const id = extractProfileId(profileUrl);
            name =
                profileUrl
                    .split('/')
                    .filter(Boolean)
                    .slice(-2)[0]
                    ?.replace(/-\w{2}$/, '')
                    .replace(/-/g, ' ') || `Profile ${id}`;
        }
        const title = row
            .find('.profile-subtitle, [class*="subtitle"], [class*="credentials"]')
            .first()
            .text()
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 120);
        const phoneText = row.text().match(/\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}/)?.[0];
        byUrl.set(profileUrl, {
            type: 'therapist',
            platform: 'psychologytoday',
            featureType: 'search',
            name: decode(name),
            profileUrl,
            profileId: extractProfileId(profileUrl),
            title: title || undefined,
            phone: formatPhone(phoneText),
            category: meta.category,
            specialty: meta.specialty || undefined,
            searchSpecialty: meta.specialty,
            searchLocation: meta.location,
            searchTaskIndex: meta.taskIndex,
            searchTaskLabel: [meta.category, meta.location].filter(Boolean).join(' | ') || undefined,
            source: 'directory_card',
            leadDetails: false,
            scrapedAt: new Date().toISOString(),
        });
    });

    return [...byUrl.values()];
}

const PT_HOST_JUNK =
    /psychologytoday|healthprofs|psicologiahoy|datadog|cloudfront|w3\.org|schema\.org|googletagmanager|google-analytics|google\.com|googleapis|gstatic|facebook\.net|sentry|vimeo|youtube|youtu\.be|tiktok|instagram|twitter|x\.com|linkedin|cloudinary|imgix|photos\.|player\./i;

/**
 * Pull the professional's real site from an interstitial / profile payload.
 * Strict: interstitial pages embed asset/analytics URLs, so a candidate must
 * look like a deliberate website link, not markup that leaked into a string.
 */
export function extractExternalWebsite(html: string): string | undefined {
    const decoded = html.replace(/\\u002F/gi, '/');
    const re = /https?:\/\/(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/[^\s"'\\<>]*)?/gi;
    for (const m of decoded.matchAll(re)) {
        const raw = m[0].replace(/[\\,;]+$/, '');
        if (raw.length > 120 || PT_HOST_JUNK.test(raw)) continue;
        try {
            const u = new URL(raw);
            if (!/^https?:$/.test(u.protocol)) continue;
            if (!u.hostname.includes('.')) continue;
            if (u.hostname.split('.').length < 2) continue;
            if (/\.(m3u8|mp4|jpe?g|png|gif|webp|css|js|woff2?|svg|ico)$/i.test(u.pathname)) continue;
            // Markup that leaked into a string (encoded tags, entities, percent-encoded paths)
            if (/%3c|%3e|%20|&[a-z]+;|<|>/.test(u.pathname + u.search)) continue;
            // Known asset/tooling hosts that commonly appear on interstitial pages
            if (/bohemiancoding|sketch\.com|figma\.com|adobe\.com|fonts\.|static\.|assets?\.|cdn\.|unpkg\.com|jsdelivr/i.test(u.hostname)) continue;
            // Path must be shallow — real practice links are homepages or one level deep
            const depth = u.pathname.split('/').filter(Boolean).length;
            if (depth > 2) continue;
            return `${u.protocol}//${u.hostname}`;
        } catch {
            /* ignore */
        }
    }
    return undefined;
}

export function extractPracticeName(html: string, lastName?: string): string | undefined {
    if (!lastName || lastName.length < 2) return undefined;
    const esc = lastName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(
        `"${esc}","(?:YES|NO|ENABLED|DISABLED|true|false)","([^"]{3,80})"|"${esc}","([^"]{3,80})"`,
        'i',
    );
    const m = html.match(re);
    const name = (m?.[1] || m?.[2])?.trim();
    if (!name) return undefined;
    if (/^(YES|NO|ENABLED|DISABLED|true|false|Female|Male|Nonbinary|More|Less|None|N\/A)$/i.test(name)) return undefined;
    if (/^\+?\d/.test(name)) return undefined;
    if (name.length < 4) return undefined;
    return name;
}

/** Parse a profile page: phone, address, credentials, website flag, specialties. */
export function parseProfileHtml(html: string, base: TherapistRecord): Partial<TherapistRecord> {
    const out: Partial<TherapistRecord> = { leadDetails: true };
    const $ = cheerio.load(html);

    // JSON-LD Person
    $('script[type="application/ld+json"]').each((_, el) => {
        try {
            const j = JSON.parse($(el).html() || '{}');
            if (j['@type'] === 'Person' || j.name) {
                if (j.telephone) out.phone = formatPhone(String(j.telephone));
                const addr = j.workLocation?.address || j.address || {};
                if (Array.isArray(j.workLocation)) {
                    const a = j.workLocation[0]?.address || {};
                    if (a.streetAddress) out.street = decode(String(a.streetAddress));
                    if (a.addressLocality) out.city = decode(String(a.addressLocality));
                    if (a.addressRegion) out.state = decode(String(a.addressRegion));
                    if (a.postalCode) out.zipCode = String(a.postalCode);
                } else {
                    if (addr.streetAddress) out.street = decode(String(addr.streetAddress));
                    if (addr.addressLocality) out.city = decode(String(addr.addressLocality));
                    if (addr.addressRegion) out.state = decode(String(addr.addressRegion));
                    if (addr.postalCode) out.zipCode = String(addr.postalCode);
                }
                if (j.name) out.name = decode(String(j.name));
            }
        } catch {
            /* ignore */
        }
    });

    const tel = $('a[href^="tel:"]').first().attr('href');
    if (tel) out.phone = formatPhone(tel.replace(/^tel:/i, ''));

    // The directory hides the real site behind an interstitial; the profile
    // flags it with "hasWebsite":true and a link to the interstitial page.
    const webLink =
        $('a[href*="/profile/"][href*="website"], a.aag-website-link, [data-x="website-link"]')
            .first()
            .attr('href') || '';
    const hasWebsiteFlag = /"hasWebsite"\s*:\s*true/i.test(html);
    if (webLink || hasWebsiteFlag) {
        if (base.profileId) {
            // Interstitial page embeds the real URL; enrichProfile resolves it.
            out.website = `https://www.psychologytoday.com/us/profile/${encodeURIComponent(base.profileId)}/website`;
        } else if (webLink.startsWith('http')) {
            out.website = webLink.split('?')[0];
        }
    }

    const lastName = String(out.name || base.name || '')
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .slice(-1)[0];
    const practice = extractPracticeName(html, lastName);
    if (practice) out.practiceName = practice;

    // Specialties from profile tags
    const specs: string[] = [];
    $('a[href*="category="], .spec-list a, [class*="specialty"] a').each((_, el) => {
        const t = $(el).text().replace(/\s+/g, ' ').trim();
        if (!t || t.length >= 60) return;
        if (/\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}/.test(t)) return;
        if (/^https?:/i.test(t)) return;
        specs.push(t);
    });
    if (specs.length) out.specialties = [...new Set(specs)].slice(0, 15);

    const title =
        $('.profile-title, .profile-subtitle, [class*="credentials"]').first().text().replace(/\s+/g, ' ').trim() ||
        $('h1 + div, h1 + p').first().text().replace(/\s+/g, ' ').trim();
    if (title && title.length < 150) out.title = title;

    const parts = [
        out.street ?? base.street,
        out.city ?? base.city,
        out.state ?? base.state,
        out.zipCode ?? base.zipCode,
    ].filter(Boolean);
    if (parts.length) out.location = parts.join(', ');

    return out;
}

export function mergeRecord(
    base: TherapistRecord,
    extra: Partial<TherapistRecord>,
): TherapistRecord {
    const out = { ...base };
    for (const [k, v] of Object.entries(extra)) {
        if (v == null || v === '') continue;
        (out as Record<string, unknown>)[k] = v;
    }
    out.scrapedAt = new Date().toISOString();
    return out;
}
