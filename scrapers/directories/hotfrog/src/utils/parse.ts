/** Document parsers for Hotfrog search + profile pages. No raw payloads on records. */
import * as cheerio from 'cheerio';
import type { BusinessRecord } from '../types.js';
import { cleanText as clean, nowIso } from './mapping.js';
import { absoluteUrl, extractBusinessId } from './slugs.js';

export interface AddressParts {
    street?: string;
    city?: string;
    state?: string;
    zipCode?: string;
}

/**
 * Raw address looks like "75 W 4th St, 33010-4706 Hialeah, FL" or
 * ", 33160 North Miami Beach, FL". Normalize into parts.
 */
export function parseAddress(raw: string): AddressParts {
    const text = clean(raw).replace(/\s*,\s*/g, ', ');
    if (!text) return {};
    // Split trailing "City, ST" (state present)
    const cityState = text.match(/,?\s*([^,]+?),\s*([A-Z]{2})\s*$/);
    let city: string | undefined;
    let state: string | undefined;
    let head = text;
    if (cityState) {
        city = clean(cityState[1]);
        state = cityState[2].toUpperCase();
        head = clean(text.slice(0, cityState.index));
    }
    // Head may be "street, ZIP City" (no state), "street, ZIP", or "street"
    let street: string | undefined;
    let zipCode: string | undefined;
    const zipCity = head.match(/,\s*(\d{5}(?:-\d{4})?)\s*([^,]*)$/);
    if (zipCity) {
        zipCode = zipCity[1];
        const rest = clean(zipCity[2]);
        if (rest && !city) city = rest;
        street = clean(head.slice(0, zipCity.index).replace(/,+$/, '')) || undefined;
    } else {
        const zip = head.match(/(\d{5}(?:-\d{4})?)\s*$/);
        if (zip) {
            zipCode = zip[1];
            street = clean(head.slice(0, zip.index).replace(/,+$/, '')) || undefined;
        } else if (head && head !== city) {
            street = clean(head.replace(/,+$/, '')) || undefined;
        }
    }
    // Some cards print "ZIP City" order (e.g. "75218 Dallas, TX") — split it.
    if (city) {
        const zipCity = city.match(/^(\d{5}(?:-\d{4})?)\s+(.+)$/);
        if (zipCity) {
            if (!zipCode) zipCode = zipCity[1];
            city = clean(zipCity[2]);
        }
    }
    if (street === '') street = undefined;
    if (city === '') city = undefined;
    return { street, city, state, zipCode };
}

function phoneList(hrefs: string[]): string[] {
    const out: string[] = [];
    for (const h of hrefs) {
        const digits = h.replace(/^tel:/i, '').replace(/[^\d+]/g, '');
        if (digits.replace(/\D/g, '').length >= 7 && !out.includes(digits)) out.push(digits);
    }
    return out;
}

function detailMeta(meta: { keyword?: string; location?: string; country?: string }): Pick<
    BusinessRecord,
    'category' | 'searchKeyword' | 'searchLocation' | 'country'
> {
    return {
        category: meta.keyword,
        searchKeyword: meta.keyword,
        searchLocation: meta.location,
        country: meta.country,
    };
}

/** Parse one search page → business rows (fast cards, no per-item fetch). */
export function parseSearchPage(
    html: string,
    meta: { keyword?: string; location?: string; country?: string },
    domain: string,
): BusinessRecord[] {
    // Empty-result pages carry this title and no cards.
    if (/No results found/i.test(html.slice(0, 8000))) return [];
    const $ = cheerio.load(html);
    const out: BusinessRecord[] = [];
    const seen = new Set<string>();

    $('.surface.entity.lm_item').each((_, el) => {
        const card = $(el);
        const anchor = card.find('.entity-title a[href*="/company/"]').first();
        const href = anchor.attr('href') || '';
        if (!href) return;
        const profileUrl = absoluteUrl(href, domain);
        if (seen.has(profileUrl)) return;
        seen.add(profileUrl);

        const name = clean(anchor.text());
        if (!name || name.length < 2) return;

        const categories = card
            .find('.entity-categories .csv-list span')
            .map((_i, s) => clean($(s).text()))
            .get()
            .filter(Boolean);
        const tags = card
            .find('.entity-tags .csv-list span')
            .map((_i, s) => clean($(s).text()))
            .get()
            .filter(Boolean);
        const addressRaw = clean(card.find('.entity-address span').first().text());
        const addr = parseAddress(addressRaw);
        const telHrefs = card
            .find('a[href^="tel:"]')
            .map((_i, a) => String($(a).attr('href') || ''))
            .get();
        const phones = phoneList(telHrefs);
        const description = clean(card.find('.entity-desc p').first().text()) || undefined;
        const imageUrl = card.find('.entity-image img').first().attr('src') || undefined;

        const location = [addr.street, addr.city, addr.state, addr.zipCode].filter(Boolean).join(', ') || undefined;

        out.push({
            type: 'business',
            featureType: 'search',
            platform: 'hotfrog',
            name,
            profileUrl,
            businessId: extractBusinessId(profileUrl),
            phone: phones[0],
            phones: phones.length ? phones : undefined,
            street: addr.street,
            city: addr.city,
            state: addr.state,
            zipCode: addr.zipCode,
            location,
            category: categories[0] || meta.keyword,
            categories: categories.length ? categories : undefined,
            tags: tags.length ? tags : undefined,
            description,
            imageUrl,
            detailsFetched: false,
            ...detailMeta(meta),
            scrapedAt: nowIso(),
        });
    });

    return out;
}

/** Enrich a row from its full profile page. */
export function parseProfilePage(html: string, base: BusinessRecord, domain: string): Partial<BusinessRecord> {
    const out: Partial<BusinessRecord> = { detailsFetched: true };
    const $ = cheerio.load(html);

    const titleName = clean($('.entity-title a').first().text() || $('h3').first().text());
    if (titleName && titleName.length >= 2 && !/find\.|book\.|review\./i.test(titleName)) out.name = titleName;

    const categories = $('.entity-categories .csv-list span')
        .map((_i, s) => clean($(s).text()))
        .get()
        .filter(Boolean);
    if (categories.length) {
        out.categories = categories;
        if (!out.category) out.category = categories[0];
    }
    const tags = $('.entity-tags .csv-list span')
        .map((_i, s) => clean($(s).text()))
        .get()
        .filter(Boolean);
    if (tags.length) out.tags = tags;

    const addressRaw = clean($('.entity-address-map summary span').first().text() || $('.entity-address span').first().text());
    if (addressRaw) {
        const addr = parseAddress(addressRaw);
        if (addr.street) out.street = addr.street;
        if (addr.city) out.city = addr.city;
        if (addr.state) out.state = addr.state;
        if (addr.zipCode) out.zipCode = addr.zipCode;
        const location = [out.street ?? base.street, out.city ?? base.city, out.state ?? base.state, out.zipCode ?? base.zipCode]
            .filter(Boolean)
            .join(', ');
        if (location) out.location = location;
    }

    const telHrefs = $('a[href^="tel:"]')
        .map((_i, a) => String($(a).attr('href') || ''))
        .get();
    const phones = phoneList(telHrefs);
    if (phones.length) {
        out.phone = phones[0];
        out.phones = phones;
    }

    // Website / email when publicly listed on the profile.
    const extLinks = $('a[href^="http"]')
        .map((_i, a) => String($(a).attr('href') || ''))
        .get()
        .filter((h) => !/hotfrog\.|google\.|facebook\.|linkedin\.|twitter\.|instagram\.|yext\.|here\.com|adsense|googletagmanager|support\.hotfrog/i.test(h));
    const website = extLinks.find((h) => /^https?:\/\//.test(h));
    if (website) out.website = website;
    const mailto = $('a[href^="mailto:"]')
        .map((_i, a) => String($(a).attr('href') || '').replace(/^mailto:/i, '').split('?')[0])
        .get()
        .filter(Boolean);
    if (mailto.length) {
        out.email = mailto[0];
        out.emails = [...new Set(mailto)];
    }
    // Fallback: plain-text email in description.
    if (!out.email) {
        const bodyText = clean($('.entity-desc').text());
        const found = bodyText.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
        if (found) {
            out.email = found[0];
            out.emails = [found[0]];
        }
    }

    const description = clean($('.entity-desc p').first().text() || $('.entity-desc').first().text());
    if (description && description.toLowerCase() !== 'business profile') out.description = description.slice(0, 2000);

    const imageUrl = $('.entity-image img, meta[property="og:image"]').first().attr('src') || $('.entity-image img').first().attr('content');
    if (imageUrl && /^https?:\/\//.test(imageUrl)) out.imageUrl = imageUrl;

    // Reviews: "No reviews yet" vs a numeric count.
    const reviewsText = clean($('.entity-reviews').text());
    if (/no reviews yet/i.test(reviewsText)) {
        out.reviewCount = 0;
    } else {
        const m = reviewsText.match(/(\d+)\s*(?:customer\s*)?reviews?/i);
        if (m) out.reviewCount = Number(m[1]);
    }

    // Geo hints from directions link (share.here.com/r/lat,lng).
    const dirHref = $('a.directions[href*="share.here.com/r/"]').first().attr('href') || '';
    const geo = dirHref.match(/\/r\/(-?\d+\.\d+),(-?\d+\.\d+)/);
    if (geo) {
        out.latitude = Number(geo[1]);
        out.longitude = Number(geo[2]);
    }

    void domain;
    return out;
}

export function mergeRecord(base: BusinessRecord, extra: Partial<BusinessRecord>): BusinessRecord {
    const out = { ...base };
    for (const [k, v] of Object.entries(extra)) {
        if (v == null || v === '') continue;
        const key = k as keyof BusinessRecord;
        if (out[key] == null || out[key] === '' || key === 'detailsFetched' || key === 'rating' || key === 'reviewCount') {
            (out as Record<string, unknown>)[k] = v;
        }
    }
    out.detailsFetched = true;
    out.scrapedAt = nowIso();
    return out;
}
