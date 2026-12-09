/**
 * Parsing for Gelbe Seiten result cards and detail pages.
 * Detail pages expose a rich schema.org block (LocalBusiness) which carries
 * address, contact, opening hours, coordinates and description; result cards
 * carry name, branch, address, phone, website and rating.
 */

import * as cheerio from 'cheerio';
import type { BusinessRecord, ReviewItem } from '../types.js';
import { decodeSiteAttribute, extractBusinessId } from './urls.js';

function cleanText(s: string | undefined | null): string {
    return String(s ?? '').replace(/\s+/g, ' ').trim();
}

/** Parse one address line like "14165 Berlin" (PLZ Stadt) or "Stadt". */
function splitZipCity(zipCity: string): { zipCode?: string; city?: string } {
    const m = zipCity.match(/^(\d{5})\s+(.*)$/);
    if (m) return { zipCode: m[1], city: cleanText(m[2]) };
    return { city: zipCity || undefined };
}

/** Split a social URL set into the array plus per-network fields. */
function collectSocials(urls: string[]): { socials: string[]; instagram?: string; facebook?: string; linkedin?: string; twitter?: string } {
    const socials: string[] = [];
    let instagram: string | undefined;
    let facebook: string | undefined;
    let linkedin: string | undefined;
    let twitter: string | undefined;
    for (const u of urls) {
        if (!/^https?:\/\//i.test(u)) continue;
        socials.push(u);
        if (/instagram\.com/i.test(u) && !instagram) instagram = u;
        else if (/facebook\.com/i.test(u) && !facebook) facebook = u;
        else if (/linkedin\.com/i.test(u) && !linkedin) linkedin = u;
        else if (/(twitter\.com|x\.com)/i.test(u) && !twitter) twitter = u;
    }
    return { socials: socials.length ? socials : [], instagram, facebook, linkedin, twitter };
}

/** Parse the schema.org graph JSON embedded in a detail page. */
export function parseDetailJsonLd(html: string): Record<string, unknown> | null {
    try {
        const $ = cheerio.load(html);
        const blocks: string[] = [];
        $('script[type="application/ld+json"]').each((_, el) => {
            blocks.push($(el).contents().text().trim());
        });
        for (const raw of blocks) {
            if (!raw.includes('LocalBusiness')) continue;
            const parsed = JSON.parse(raw);
            const candidates = Array.isArray(parsed) ? parsed : [parsed];
            for (const node of candidates) {
                const graph = Array.isArray(node?.['@graph']) ? node['@graph'] : [node];
                for (const entry of graph) {
                    const types = entry?.['@type'];
                    const typeList = Array.isArray(types) ? types : [types];
                    if (typeList.some((t: string) => /LocalBusiness|ProfessionalService|Store|Office/i.test(String(t)))) {
                        return entry as Record<string, unknown>;
                    }
                }
            }
        }
    } catch {
        /* fall through to field-based parsing */
    }
    return null;
}

/** Parse a full detail page (/gsbiz/{id}) into record fields. */
export function parseDetailPage(html: string, _base: BusinessRecord): Partial<BusinessRecord> {
    const out: Partial<BusinessRecord> = {};
    const $ = cheerio.load(html);

    // ── Structured block first (richest, most reliable) ──
    const ld = parseDetailJsonLd(html);
    if (ld) {
        const addr = (ld['address'] ?? {}) as Record<string, string>;
        if (addr.streetAddress) out.street = cleanText(addr.streetAddress);
        if (addr.addressLocality) out.city = cleanText(addr.addressLocality);
        if (addr.postalCode) out.zipCode = cleanText(addr.postalCode);
        const name = cleanText(ld['name'] as string);
        if (name) out.name = name;
        const phone = cleanText(ld['telephone'] as string);
        if (phone) out.phone = phone;
        const fax = cleanText(ld['faxNumber'] as string);
        if (fax) out.fax = fax;
        const desc = cleanText(ld['description'] as string);
        if (desc) out.description = desc;
        const payment = cleanText(ld['paymentAccepted'] as string);
        if (payment) out.paymentAccepted = payment;
        const lat = Number.parseFloat(String(ld['latitude'] ?? ''));
        if (Number.isFinite(lat)) out.lat = lat;
        const lng = Number.parseFloat(String(ld['longitude'] ?? ''));
        if (Number.isFinite(lng)) out.lng = lng;
        const sameAs = ld['sameAs'];
        if (typeof sameAs === 'string' && /^https?:\/\//i.test(sameAs)) out.website = sameAs;
        const logo = cleanText(ld['logo'] as string);
        if (logo) out.logoUrl = logo;
        if (Array.isArray(ld['openingHours'])) {
            out.openingHours = (ld['openingHours'] as unknown[]).map((h) => cleanText(String(h))).filter(Boolean);
        }
        if (Array.isArray(ld['keywords'])) {
            out.keywords = (ld['keywords'] as unknown[]).map((k) => cleanText(String(k))).filter(Boolean);
        }
        if (typeof ld['url'] === 'string') out.profileUrl = ld['url'];
    }

    // ── Fill gaps from the visible modules ──
    if (!out.name) {
        const h1 = cleanText($('h1').first().text());
        if (h1) out.name = h1;
    }
    if (!out.category) {
        const branch = cleanText($('.mod-Detailsiste__branche, [class*="branche"]').first().text());
        if (branch) out.category = branch;
    }

    // Contact module: address line, phone(s), website button
    const contact = $('.mod-Kontaktdaten').first();
    if (contact.length) {
        if (!out.phone) {
            const tel = contact.find('a[href^="tel:"]').first().attr('href') || '';
            const telNum = cleanText(tel.replace(/^tel:/i, '')).replace(/^(\+49|0049)/, '0').replace(/[^\d+]/g, '');
            if (telNum) out.phone = telNum;
        }
        if (!out.website) {
            const webHref = contact.find('a[href*="//"]').filter((_, el) => {
                const href = $(el).attr('href') || '';
                return !/gelbeseiten\.de|tel:|mailto:/i.test(href);
            }).first().attr('href');
            if (webHref && /^https?:\/\//i.test(webHref)) out.website = webHref;
        }
        if (!out.street) {
            const addrText = cleanText(contact.text());
            const m = addrText.match(/([A-ZÄÖÜ][^,]{2,60},\s*\d{5}\s+[A-ZÄÖÜ][^,]+)/);
            if (m) {
                const [streetPart, rest] = m[1].split(',').map((p) => cleanText(p));
                out.street = streetPart;
                const zc = splitZipCity(rest || '');
                out.zipCode = out.zipCode ?? zc.zipCode;
                out.city = out.city ?? zc.city;
            }
        }
    }

    // Detail-page website button (base64-encoded)
    if (!out.website) {
        const ws = $('[data-webseitelink]').first().attr('data-webseitelink');
        const dec = decodeSiteAttribute(ws);
        if (dec) out.website = dec;
    }

    // Opening hours status line on the detail page
    if (!out.openingHoursToday) {
        const state = cleanText($('.oeffnungszeitKompakt__text').first().text());
        if (state) out.openingHoursToday = state;
    }

    // ── Ratings aggregate: "5,0 von 5  2 Bewertungen" ──
    const gesamt = cleanText($('.mod-Bewertungen__gesamt__left').first().text());
    const gesamtMatch = gesamt.match(/(\d+[.,]?\d*)\s*von\s*5/i);
    if (gesamtMatch) out.rating = Number.parseFloat(gesamtMatch[1].replace(',', '.'));
    const gesamtCount = cleanText($('.mod-Bewertungen__gesamt__right').first().text()).match(/(\d+)/);
    if (gesamtCount) out.reviewCount = Number.parseInt(gesamtCount[1], 10);

    // Fallback aggregates from the participant header ("5,0 5.0 2 Bewertungen").
    if (out.rating === undefined || out.reviewCount === undefined) {
        const head = cleanText($('.mod-TeilnehmerKopf__bewertungen').first().text());
        if (head) {
            if (out.rating === undefined) {
                const rm = head.match(/(\d+[.,]?\d*)/);
                if (rm) out.rating = Number.parseFloat(rm[1].replace(',', '.'));
            }
            if (out.reviewCount === undefined) {
                const cm = head.match(/(\d+)\s*Bewertungen?/i);
                if (cm) out.reviewCount = Number.parseInt(cm[1], 10);
            }
        }
    }

    // ── Emails: only the directory page itself ever lists one; otherwise the
    // lead-enrichment step hunts on the business website. ──
    const pageEmails = new Set<string>();
    for (const m of html.matchAll(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g)) {
        const v = m[0].toLowerCase();
        if (!/(gelbeseiten\.de|it2media|example|sentry|schema\.org|wixpress|\.png|\.jpg|\.gif|\.webp)/.test(v)) {
            pageEmails.add(v);
        }
    }
    if (pageEmails.size) out.emails = [...pageEmails];
    if (pageEmails.size && !out.email) out.email = [...pageEmails][0];

    // Socials from the detail page (business's own links, not the portal's)
    const socialUrls: string[] = [];
    $('a[href]').each((_, el) => {
        const href = $(el).attr('href') || '';
        if (/instagram\.com|facebook\.com|linkedin\.com|twitter\.com|x\.com/i.test(href) && !/gelbeseiten/i.test(href) && !/\/sharer|\/share\?|\/intent\//i.test(href)) {
            socialUrls.push(href.split('?')[0]);
        }
    });
    const socials = collectSocials([...new Set(socialUrls)]);
    const portalOwn = (u?: string) => Boolean(u && /gelbe\.seiten|gelbeseiten/i.test(u));
    const cleanedSocials = socials.socials.filter((u) => !(u.includes('instagram.com') && portalOwn(u)));
    if (cleanedSocials.length) {
        out.socials = cleanedSocials;
        out.instagram = portalOwn(socials.instagram) ? undefined : socials.instagram;
        out.facebook = portalOwn(socials.facebook) ? undefined : socials.facebook;
        out.linkedin = portalOwn(socials.linkedin) ? undefined : socials.linkedin;
        out.twitter = portalOwn(socials.twitter) ? undefined : socials.twitter;
    }

    return out;
}

export interface SearchMeta {
    category: string;
    city?: string;
    keyword?: string;
    mode?: string;
    taskIndex?: number;
    taskLabel?: string;
}

/**
 * Parse one results page into rows (fields available on the card).
 * Accepts either a full results page or the JSON envelope the directory
 * returns for follow-up batches (with the same markup in its html field).
 */
export function parseListingHtml(html: string, meta: SearchMeta): BusinessRecord[] {
    let markup = html;
    const trimmed = html.trimStart();
    if (trimmed.startsWith('{')) {
        try {
            const envelope = JSON.parse(trimmed);
            if (typeof envelope?.['html'] === 'string') markup = envelope.html;
        } catch {
            /* not an envelope — parse as-is */
        }
    }
    const $ = cheerio.load(markup);
    const rows: BusinessRecord[] = [];

    $('article[data-teilnehmerid]').each((_, el) => {
        const card = $(el);
        const detailUrl = card.find('a[href*="/gsbiz/"]').first().attr('href') || '';
        if (!detailUrl) return;

        const name = cleanText(card.find('h2[data-wipe-name], .mod-Treffer__name').first().text());
        const branch = cleanText(card.find('.mod-Treffer--besteBranche').first().text());

        // Address: "Street, 12345 City (District)  distance"
        const addrRaw = cleanText(card.find('.mod-AdresseKompakt__adress-text').first().text());
        const distMatch = addrRaw.match(/(\d+[.,]?\d*\s*km)\s*$/);
        const distanceKm = distMatch ? distMatch[1] : undefined;
        const districtMatch = addrRaw.match(/\(([^)]+)\)/);
        const addrMain = addrRaw.replace(/\s*\(\s*[^)]*\s*\)\s*/, '').replace(/\d+[.,]?\d*\s*km\s*$/, '').trim();

        let street: string | undefined;
        let zipCode: string | undefined;
        let city: string | undefined;
        const parts = addrMain.split(',').map((p) => cleanText(p)).filter(Boolean);
        if (parts.length >= 2) {
            street = parts[0];
            const zc = splitZipCity(parts[1]);
            zipCode = zc.zipCode;
            city = zc.city;
        } else if (parts.length === 1) {
            const zc = splitZipCity(parts[0]);
            zipCode = zc.zipCode;
            city = zc.city;
        }

        // Phone (plain text on the card)
        const phone = cleanText(card.find('.mod-TelefonnummerKompakt__phoneNumber').first().text()) || undefined;

        // Website button (base64-encoded attribute)
        const website =
            decodeSiteAttribute(card.find('[data-webseitelink]').first().attr('data-webseitelink')) ||
            undefined;

        // Opening-hours status line
        const openingHoursToday = cleanText(card.find('.oeffnungszeitKompakt__text').first().text()) || undefined;

        // Free-text teaser
        const freitext = cleanText(card.find('.mod-Treffer__freitext').first().text()) || undefined;

        const rec: BusinessRecord = {
            type: 'business',
            platform: 'gelbeseiten',
            featureType: 'search',
            name: name || 'Unknown',
            category: branch || meta.category,
            branch: branch || undefined,
            description: freitext,
            profileUrl: detailUrl,
            profileId: card.attr('data-teilnehmerid') || extractBusinessId(detailUrl) || undefined,
            phone,
            website,
            street,
            city,
            zipCode,
            district: districtMatch ? cleanText(districtMatch[1]) : undefined,
            location: [street, [zipCode, city].filter(Boolean).join(' ')].filter(Boolean).join(', ') || undefined,
            distanceKm,
            openingHoursToday,
            source: 'search',
            detailsFetched: false,
            leadDetails: false,
            searchCity: meta.city || undefined,
            searchCategory: meta.mode === 'keyword' ? undefined : meta.category,
            searchKeyword: meta.keyword,
            searchMode: meta.mode,
            searchTaskIndex: meta.taskIndex,
            searchTaskLabel: meta.taskLabel,
            scrapedAt: new Date().toISOString(),
        };
        rows.push(rec);
    });

    return rows;
}

/** Parse reviews from a detail page (public aggregate + visible review texts). */
export function parseReviews(html: string): ReviewItem[] {
    const $ = cheerio.load(html);
    const reviews: ReviewItem[] = [];

    // Review cards are <li> list items with a head (date, stars, source)
    // and a body (review text), plus an optional reviewer name.
    $("li[class*='bewertung-list__item']").each((_, el) => {
        const item = $(el);
        const date = cleanText(item.find('[class*="bewertung-date"]').first().text()) || undefined;
        const starsTitle = item.find('.mod-Stars').first().attr('title') || '';
        const starsMatch = starsTitle.match(/(\d+[.,]?\d*)\s*\/\s*5/);
        const rating = starsMatch ? Number.parseFloat(starsMatch[1].replace(',', '.')) : undefined;
        const source = cleanText(item.find('[class*="bottom-url"]').first().text()) || undefined;
        const author = cleanText(item.find('[class*="bewerter-name"]').first().text()) || undefined;
        const text = cleanText(item.find('[class*="bewertung-text"]').first().text()) || undefined;

        if (date || text || author || rating !== undefined) {
            reviews.push({ date, rating, source, author, text });
        }
    });

    return reviews;
}

/** Merge parsed fields into a record without ever dropping existing data. */
export function mergeRecord(base: BusinessRecord, patch: Partial<BusinessRecord>): BusinessRecord {
    const merged: BusinessRecord = { ...base };
    for (const [key, value] of Object.entries(patch)) {
        if (value === undefined || value === null || value === '') continue;
        if (key === 'emails' && merged.emails?.length) {
            merged.emails = [...new Set([...merged.emails, ...(value as string[])])];
            continue;
        }
        (merged as unknown as Record<string, unknown>)[key] = value;
    }
    return merged;
}
