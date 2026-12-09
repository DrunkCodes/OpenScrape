/**
 * Page parsing for PagesJaunes. Canonical listing pages embed a structured
 * ItemList (name, address, id, image) alongside per-card detail blocks; profile
 * pages embed a full LocalBusiness object. This module turns any of those
 * pages into plain records — it is the only site-specific mapping layer.
 */

import * as cheerio from 'cheerio';

export interface ParsedBusiness {
    proId: string | null;
    name: string;
    profileUrl: string | null;
    street: string | null;
    city: string | null;
    zipCode: string | null;
    imageUrl: string | null;
}

export interface ParsedCard extends ParsedBusiness {
    rating: number | null;
    ratingSource: 'pagesjaunes' | 'google' | null;
    reviewCount: number | null;
    website: string | null;
    description: string | null;
}

export interface ParsedProfile extends ParsedBusiness {
    phone: string | null;
    rating: number | null;
    reviewCount: number | null;
    categories: string[];
    openingHours: Array<{ days: string[]; opens: string | null; closes: string | null }>;
    paymentAccepted: string[] | null;
    geo: { lat: number; lng: number } | null;
    description: string | null;
    website: string | null;
    siret: string | null;
    siren: string | null;
    legalForm: string | null;
    workforce: string | null;
    emails: string[];
    socials: Record<string, string>;
    reviews: Array<{ rating: number | null; date: string | null; author: string | null; text: string }>;
}

const DAY_MAP: Record<string, string> = {
    monday: 'Monday',
    tuesday: 'Tuesday',
    wednesday: 'Wednesday',
    thursday: 'Thursday',
    friday: 'Friday',
    saturday: 'Saturday',
    sunday: 'Sunday',
    lundi: 'Monday',
    mardi: 'Tuesday',
    mercredi: 'Wednesday',
    jeudi: 'Thursday',
    vendredi: 'Friday',
    samedi: 'Saturday',
    dimanche: 'Sunday',
};

function textOf($: cheerio.CheerioAPI, sel: string): string | null {
    const t = $(sel).first().text().replace(/\s+/g, ' ').trim();
    return t || null;
}

function decodeHtmlEntities(s: string): string {
    return s
        .replace(/&amp;/g, '&')
        .replace(/&#0?39;/g, "'")
        .replace(/&quot;/g, '"')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&nbsp;/g, ' ');
}

/** Pull all JSON-LD islands out of a page. */
export function parseJsonLd(html: string): Record<string, unknown>[] {
    const out: Record<string, unknown>[] = [];
    for (const m of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/gi)) {
        try {
            const data = JSON.parse(m[1]) as unknown;
            if (Array.isArray(data)) out.push(...(data as Record<string, unknown>[]));
            else if (data && typeof data === 'object') out.push(data as Record<string, unknown>);
        } catch {
            /* skip malformed island */
        }
    }
    return out;
}

function findLocalBusiness(jsonLd: Record<string, unknown>[]): Record<string, unknown> | null {
    for (const d of jsonLd) {
        const t = d['@type'];
        const types = Array.isArray(t) ? t.map(String) : t ? [String(t)] : [];
        if (types.includes('LocalBusiness')) return d;
    }
    return null;
}

/** Decode the base64 link envelope used for card-level outbound links. */
export function decodeDataPjlb(json: string | undefined): string | null {
    if (!json) return null;
    try {
        const obj = JSON.parse(json) as { url?: string };
        if (!obj.url) return null;
        if (obj.url.startsWith('http')) return obj.url;
        const decoded = Buffer.from(obj.url, 'base64').toString('utf-8');
        if (/^https?:\/\//.test(decoded)) return decoded;
        return null;
    } catch {
        return null;
    }
}

/** Structured ItemList from a canonical listing page (20 rows per page). */
export function parseListingItems(html: string): ParsedBusiness[] {
    const out: ParsedBusiness[] = [];
    const jsonLd = parseJsonLd(html);
    for (const d of jsonLd) {
        if (d['@type'] !== 'ItemList') continue;
        const elements = Array.isArray(d.itemListElement) ? d.itemListElement : [];
        for (const el of elements) {
            const item = (el as { item?: Record<string, unknown> }).item;
            if (!item || typeof item !== 'object') continue;
            const url = typeof item['@id'] === 'string' ? item['@id'] : typeof item.url === 'string' ? item.url : null;
            const idMatch = url?.match(/\/pros\/(\d+)/) ?? url?.match(/#epj-(\d+)/);
            const address = (item.address ?? {}) as Record<string, unknown>;
            out.push({
                proId: idMatch ? idMatch[1] : null,
                name: typeof item.name === 'string' ? decodeHtmlEntities(item.name).trim() : 'Unknown',
                profileUrl: url ? `https://www.pagesjaunes.fr/pros/${idMatch ? idMatch[1] : ''}`.replace(/\/$/, '') : null,
                street: typeof address.streetAddress === 'string' ? decodeHtmlEntities(address.streetAddress).trim() : null,
                city: typeof address.addressLocality === 'string' ? decodeHtmlEntities(address.addressLocality).trim() : null,
                zipCode: typeof address.postalCode === 'string' ? address.postalCode : null,
                imageUrl: typeof item.image === 'string' ? item.image : null,
            });
        }
        if (out.length) break;
    }

    if (!out.length) {
        // Card-structure fallback: works on every listing variant.
        const $ = cheerio.load(html);
        $('div[class*="bi-clic-mobile"]').each((_, el) => {
            const card = $(el);
            const anchor = card.find('a[class*="bi-denomination"]').first();
            const href = anchor.attr('href') ?? '';
            let proId: string | null = null;
            const hrefMatch = href.match(/\/pros\/(\d+)/);
            if (hrefMatch) {
                proId = hrefMatch[1];
            } else {
                const statsAttr = card.find('[data-pjstats]').first().attr('data-pjstats');
                if (statsAttr) {
                    try {
                        const stats = JSON.parse(statsAttr) as { numClient?: string };
                        if (stats.numClient) proId = stats.numClient;
                    } catch {
                        /* ignore */
                    }
                }
                if (!proId) {
                    const cardHtml = card.html() ?? '';
                    const anyId = cardHtml.match(/numClient":"(\d+)/) ?? cardHtml.match(/bi-hours-(\d{7,10})/);
                    if (anyId) proId = anyId[1];
                }
            }
            if (!proId) return;
            const addrText = card.find('[class*="bi-address"]').first().text().replace(/\s+/g, ' ').trim();
            const zipMatch = addrText.match(/\b(\d{5})\b/);
            out.push({
                proId,
                name: decodeHtmlEntities(anchor.text().replace(/\s+/g, ' ').trim()) || 'Unknown',
                profileUrl: `https://www.pagesjaunes.fr/pros/${proId}`,
                street: addrText || null,
                city: null,
                zipCode: zipMatch ? zipMatch[1] : null,
                imageUrl: null,
            });
        });
    }
    return out;
}

/** Card-level extras: rating, review count, website, description. */
export function parseListingCardExtras(html: string): Map<string, ParsedCard> {
    const map = new Map<string, ParsedCard>();
    const $ = cheerio.load(html);
    $('div[class*="bi-clic-mobile"]').each((_, el) => {
        const card = $(el);
        let proId: string | null = null;
        const statsAttr = card.find('[data-pjstats]').first().attr('data-pjstats');
        if (statsAttr) {
            try {
                const stats = JSON.parse(statsAttr) as { numClient?: string };
                if (stats.numClient) proId = stats.numClient;
            } catch {
                /* ignore */
            }
        }
        if (!proId) return;

        // Rating: prefer the PagesJaunes rating block, fall back to Google.
        let rating: number | null = null;
        let ratingSource: 'pagesjaunes' | 'google' | null = null;
        let reviewCount: number | null = null;

        const ratingLabel = card.find('[aria-label*="Note moyenne"]').first().attr('aria-label') ?? '';
        const ratingMatch = ratingLabel.match(/Note moyenne\s*([\d,.]+)\s*\/\s*5/i);
        if (ratingMatch) {
            rating = Number.parseFloat(ratingMatch[1].replace(',', '.'));
            ratingSource = 'pagesjaunes';
        }

        const pjReviews = textOf($, '.bi-rating') ?? card.find('.bi-rating').first().text().trim() ?? '';
        const pjCount = pjReviews.match(/(\d+)\s*avis/i);
        if (pjCount) {
            reviewCount = Number.parseInt(pjCount[1], 10);
            if (rating == null) ratingSource = 'pagesjaunes';
        }

        const googleBlock = card.find('[class*="avis-partenaire"]').first().text().replace(/\s+/g, ' ');
        const gRating = googleBlock.match(/([\d,.]+)\s*sur\s*Google/i);
        const gCount = googleBlock.match(/\((\d+)\s*avis\)/i);
        if (gRating) {
            rating = Number.parseFloat(gRating[1].replace(',', '.'));
            ratingSource = 'google';
        }
        if (gCount) reviewCount = Number.parseInt(gCount[1], 10);

        const website =
            decodeDataPjlb(card.find('a[class*="bi-website"]').first().attr('data-pjlb')) ?? null;
        const description = textOf($, '[class*="bi-description"]') ?? null;

        map.set(proId, {
            proId,
            name: '',
            profileUrl: null,
            street: null,
            city: null,
            zipCode: null,
            imageUrl: null,
            rating,
            ratingSource,
            reviewCount,
            website,
            description: description ? decodeHtmlEntities(description).slice(0, 500) : null,
        });
    });
    return map;
}

/** Total result count from the results header. */
export function parseListingTotal(html: string): number | null {
    const m =
        html.match(/id="SEL-nbresultat"[^>]*>\s*([\d\s\u00a0,]+)/i) ??
        html.match(/([\d\s\u00a0,]{2,})\s*r[ée]sultats?/i);
    if (!m) return null;
    const n = Number.parseInt(m[1].replace(/[\s\u00a0,]/g, ''), 10);
    return Number.isFinite(n) ? n : null;
}

/** Last page number from the pagination block. */
export function parseListingMaxPage(html: string): number | null {
    const m = html.match(/Page\s*\d+\s*\/\s*(\d+)/i);
    if (m) return Number.parseInt(m[1], 10);
    const pages = [...html.matchAll(/[?&]page=(\d+)/g)].map((x) => Number.parseInt(x[1], 10));
    return pages.length ? Math.max(...pages) : null;
}

/** Full profile page → structured record. */
export function parseProfilePage(html: string, profileUrl: string): ParsedProfile {
    const jsonLd = parseJsonLd(html);
    const biz = findLocalBusiness(jsonLd);
    const $ = cheerio.load(html);

    const address = (biz?.address ?? {}) as Record<string, unknown>;
    const agg = (biz?.aggregateRating ?? {}) as Record<string, unknown>;

    const name =
        (typeof biz?.name === 'string' ? decodeHtmlEntities(biz.name).trim() : '') ||
        textOf($, 'h1') ||
        'Unknown';

    const url = typeof biz?.url === 'string' ? biz.url : profileUrl;
    const idMatch = url.match(/\/pros\/(\d+)/) ?? profileUrl.match(/\/pros\/(\d+)/) ?? null;

    // Categories from the @type array beyond the LocalBusiness base.
    const rawTypes = Array.isArray(biz?.['@type']) ? (biz?.['@type'] as unknown[]) : [];
    const categories = rawTypes
        .map(String)
        .filter((t) => t !== 'LocalBusiness' && !t.startsWith('http'))
        .slice(0, 10);

    const openingHours: Array<{ days: string[]; opens: string | null; closes: string | null }> = [];
    const specs = Array.isArray(biz?.openingHoursSpecification) ? biz?.openingHoursSpecification : [];
    for (const spec of specs as Record<string, unknown>[]) {
        const daysRaw = Array.isArray(spec.dayOfWeek) ? spec.dayOfWeek : [spec.dayOfWeek];
        const days = daysRaw
            .map((d) => DAY_MAP[String(d).replace('https://schema.org/', '').toLowerCase()] ?? null)
            .filter((d): d is string => !!d);
        if (!days.length) continue;
        openingHours.push({
            days,
            opens: typeof spec.opens === 'string' ? spec.opens : null,
            closes: typeof spec.closes === 'string' ? spec.closes : null,
        });
    }

    const paymentAccepted =
        typeof biz?.paymentAccepted === 'string'
            ? biz.paymentAccepted.split(',').map((p) => p.trim()).filter(Boolean)
            : null;

    const geoObj = (biz?.geo ?? {}) as Record<string, unknown>;
    const lat = typeof geoObj.latitude === 'number' ? geoObj.latitude : Number.parseFloat(String(geoObj.latitude ?? ''));
    const lng = typeof geoObj.longitude === 'number' ? geoObj.longitude : Number.parseFloat(String(geoObj.longitude ?? ''));
    const geo =
        Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;

    // Lead details from the page surface.
    const socials: Record<string, string> = {};
    for (const m of html.matchAll(/https:\/\/(?:www\.)?(facebook|instagram|linkedin|twitter|x)\.com\/[A-Za-z0-9_.\-/]+/g)) {
        const host = m[1].toLowerCase();
        const key = host === 'twitter' || host === 'x' ? 'twitter' : host;
        if (!socials[key]) socials[key] = m[0];
    }
    for (const m of html.matchAll(/https:\/\/(?:www\.)?tiktok\.com\/@[A-Za-z0-9_.]+/g)) {
        if (!socials.tiktok) socials.tiktok = m[0];
    }

    const emails = [
        ...new Set(
            [...html.matchAll(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g)]
                .map((m) => m[0])
                .filter((e) => !/pagesjaunes|solocal|example|sentry|wixpress|schema\.org/i.test(e)),
        ),
    ].slice(0, 5);

    // Website: direct external links first, then decoded envelopes.
    let website: string | null = null;
    const excluded = /pagesjaunes|solocal|schema\.org|apple\.com|google|doubleclick|adnxs|privacy-center|smartadserver|criteo|amazon-adsystem|w3\.org|appconsent/i;
    for (const m of html.matchAll(/<a[^>]+href="(https?:\/\/[^"]+)"[^>]*>/g)) {
        const u = decodeHtmlEntities(m[1]);
        if (!excluded.test(u)) {
            website = u;
            break;
        }
    }
    if (!website) {
        for (const m of html.matchAll(/data-pjlb='([^']+)'/g)) {
            const decoded = decodeDataPjlb(m[1]);
            if (decoded && !excluded.test(decoded)) {
                website = decoded;
                break;
            }
        }
    }

    // Legal block.
    const legalText = $('section:contains("informations légales"), div:contains("SIREN")').first().text().replace(/\s+/g, ' ');
    const legalSource = legalText || html;
    const siret = legalSource.match(/\b(\d{3}[\s.]?\d{3}[\s.]?\d{5})\b/)?.[1]?.replace(/[\s.]/g, '') ?? null;
    const siren = legalSource.match(/\b(\d{3}[\s.]?\d{3}[\s.]?\d{3})\b(?![\d\s.]*\d{5})/)?.[1]?.replace(/[\s.]/g, '') ?? null;
    const legalForm = legalSource.match(/Forme juridique[^A-Za-z]*([A-Za-zÀ-ÿ0-9 .'-]{2,40})/)?.[1]?.trim() ?? null;
    const workforce = legalSource.match(/Effectif[^A-Za-z0-9]*([A-Za-z0-9À-ÿ .'-]{2,40})/)?.[1]?.trim() ?? null;

    // Reviews on the profile page.
    const reviews: ParsedProfile['reviews'] = [];
    $('[class*="avis-item"], [class*="review-item"], [class*="bloc-avis"] [class*="avis"]').each((_, el) => {
        if (reviews.length >= 20) return;
        const block = $(el);
        const text = block.text().replace(/\s+/g, ' ').trim();
        if (text.length < 25) return;
        const ratingLabel = block.find('[aria-label*="Note"], [aria-label*="note"]').first().attr('aria-label') ?? '';
        const rating = Number.parseFloat(ratingLabel.replace(/[^\d,.]/g, '').replace(',', '.')) || null;
        const date =
            block
                .text()
                .match(/(\d{1,2}\s+(?:janvier|février|mars|avril|mai|juin|juillet|août|septembre|octobre|novembre|décembre)\s+\d{4})/i)?.[1] ?? null;
        reviews.push({ rating, date, author: null, text: text.slice(0, 800) });
    });

    const phone =
        (typeof biz?.telephone === 'string' ? biz.telephone.trim() : null) ??
        $('a[href^="tel:"]').first().attr('href')?.replace(/^tel:/, '').trim() ??
        null;

    const description = typeof biz?.description === 'string' ? decodeHtmlEntities(biz.description).slice(0, 1200) : null;

    return {
        proId: idMatch ? idMatch[1] : null,
        name,
        profileUrl,
        phone,
        street: typeof address.streetAddress === 'string' ? decodeHtmlEntities(address.streetAddress).trim() : null,
        city: typeof address.addressLocality === 'string' ? decodeHtmlEntities(address.addressLocality).trim() : null,
        zipCode: typeof address.postalCode === 'string' ? String(address.postalCode) : null,
        rating: typeof agg.ratingValue === 'number' ? agg.ratingValue : null,
        reviewCount: typeof agg.reviewCount === 'number' ? agg.reviewCount : null,
        categories,
        openingHours,
        paymentAccepted,
        geo,
        description,
        website,
        siret,
        siren,
        legalForm,
        workforce,
        emails,
        socials,
        reviews,
        imageUrl: typeof biz?.image === 'string' ? biz.image : null,
    };
}
