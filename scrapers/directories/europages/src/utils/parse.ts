/**
 * Structured readers for Europages result pages and company pages.
 *
 * Two entry points:
 *  - `readResultPage` — every company shown on one results page, plus how many
 *    companies the directory reports for that search.
 *  - `readCompanyPage` — one complete company profile: contact details, address,
 *    coordinates, activity, product categories and published products.
 *
 * Readers are defensive: a missing block yields an empty value, never a throw.
 */
import * as cheerio from 'cheerio';
import type { GeoPoint } from '../types.js';
import { absoluteUrl, extractCompanyId, socialPlatformFor } from './slugs.js';

export interface CompanyCard {
    name: string;
    companyId: string | null;
    companyUrl: string | null;
    country: string | null;
    countryCode: string | null;
    city: string | null;
    supplierTypes: string[];
    distributionArea: string | null;
    foundingYear: number | null;
    employeeCount: string | null;
    description: string | null;
    products: string[];
    productCount: number | null;
    logoUrl: string | null;
}

export interface ReadResultPage {
    companies: CompanyCard[];
    totalAvailable: number | null;
    totalPages: number | null;
    hasNextPage: boolean;
}

export interface CompanyProfile {
    name: string;
    companyId: string | null;
    companyUrl: string | null;
    /**
     * The page's own canonical address for this company, as the page declares
     * it. Used to confirm a requested company link really resolved to that
     * company instead of a fallback page.
     */
    resolvedUrl: string | null;
    country: string | null;
    countryCode: string | null;
    city: string | null;
    street: string | null;
    postalCode: string | null;
    geo: GeoPoint | null;
    phone: string | null;
    phones: string[];
    website: string | null;
    socials: Record<string, string>;
    supplierTypes: string[];
    distributionArea: string | null;
    foundingYear: number | null;
    employeeCount: string | null;
    categories: string[];
    products: string[];
    productCount: number | null;
    description: string | null;
    logoUrl: string | null;
    imageUrl: string | null;
}

const clean = (value: string | undefined | null): string => String(value ?? '').replace(/\s+/g, ' ').trim();

/**
 * The company mark can sit inside its wrapper or carry the marker on the image
 * itself, so both placements are accepted (always resolving to an image).
 */
const LOGO_SELECTOR = '[data-test="company-logo"] img, img[data-test="company-logo"]';

/** Teaser snippets arrive wrapped in a leading ellipsis. */
const cleanTeaser = (value: string | undefined | null): string =>
    clean(value)
        .replace(/^(?:\.{3}|…)+\s*/, '')
        .replace(/\s*(?:\.{3}|…)+$/, '')
        .trim();

function toNumber(value: string | undefined | null): number | null {
    const match = String(value ?? '').replace(/,/g, '').match(/-?\d+(\.\d+)?/);
    if (!match) return null;
    const parsed = Number.parseFloat(match[0]);
    return Number.isFinite(parsed) ? parsed : null;
}

/**
 * International phone numbers arrive in many shapes. Keep the country code and
 * digits, and render one canonical `+<country><number>` value.
 */
export function normalizeInternationalPhone(raw: string | null | undefined): string | null {
    const value = clean(raw);
    if (!value) return null;
    if (/[a-z]{3,}/i.test(value.replace(/^(tel|phone|téléphone|telefon|telefono)\s*:?/i, ''))) return null;
    const digits = value.replace(/\D/g, '');
    if (digits.length < 8 || digits.length > 15) return null;
    return `+${digits}`;
}

/** One structured-data Organization node per company on the page, keyed by link. */
function organizationsFromMetadata($: cheerio.CheerioAPI): Map<string, Record<string, unknown>> {
    const index = new Map<string, Record<string, unknown>>();
    $('script[type="application/ld+json"]').each((_, el) => {
        let parsed: unknown;
        try {
            parsed = JSON.parse($(el).text() || '{}');
        } catch {
            return;
        }
        const graph = (parsed as { '@graph'?: unknown[] })['@graph'];
        const nodes = Array.isArray(graph) ? graph : [parsed];
        for (const node of nodes) {
            const list = (node as { itemListElement?: unknown[] }).itemListElement;
            if (!Array.isArray(list)) continue;
            for (const entry of list) {
                const item = (entry as { item?: Record<string, unknown> }).item;
                const url = item?.url as string | undefined;
                if (!item || !url) continue;
                index.set(url.split('?')[0], item);
            }
        }
    });
    return index;
}

function addressFromMetadata(node: Record<string, unknown> | undefined): {
    countryCode: string | null;
    city: string | null;
    street: string | null;
    postalCode: string | null;
} {
    const address = (node?.address ?? {}) as Record<string, unknown>;
    const text = (value: unknown): string | null => {
        const out = clean(String(value ?? ''));
        return out || null;
    };
    return {
        countryCode: text(address.addressCountry),
        city: text(address.addressLocality),
        street: text(address.streetAddress),
        postalCode: text(address.postalCode),
    };
}

/** Split "Germany, Vreden" into market + city without splitting the city itself. */
function splitCountryCity(label: string): { country: string | null; city: string | null } {
    const value = clean(label);
    if (!value) return { country: null, city: null };
    const parts = value.split(',');
    const country = clean(parts.shift() ?? '') || null;
    const city = clean(parts.join(',')) || null;
    return { country, city };
}

function readCards($: cheerio.CheerioAPI, metadata: Map<string, Record<string, unknown>>): CompanyCard[] {
    const cards: CompanyCard[] = [];

    $('div.company-tile').each((_, el) => {
        const tile = $(el);
        const nameLink = tile.find('[data-test="company-name"]').first();
        const name = clean(nameLink.text());
        if (!name) return;

        const href =
            nameLink.attr('href') ?? tile.find('a[href^="/"]').first().attr('href') ?? null;
        const companyUrl = href ? absoluteUrl(href.split('?')[0]) : null;
        const node = companyUrl ? metadata.get(companyUrl.split('?')[0]) : undefined;

        const labelText = clean(tile.find('.label').first().text());
        const { country, city } = splitCountryCity(labelText);
        const metaAddress = addressFromMetadata(node);

        const supplierTypes = tile
            .find('[data-test="supplier-types"]')
            .map((__, entry) => clean($(entry).text()))
            .get()
            .flatMap((value) => value.split(/\s*\n\s*/))
            .map((value) => clean(value))
            .filter(Boolean);

        const productCountText = clean(tile.find('[data-test="product-count"]').first().text());

        cards.push({
            name,
            companyId: companyUrl ? extractCompanyId(companyUrl) : null,
            companyUrl,
            country: country,
            countryCode: metaAddress.countryCode,
            city: city ?? metaAddress.city,
            supplierTypes: [...new Set(supplierTypes)],
            distributionArea:
                clean(tile.find('[data-test="distribution-area"]').first().text())
                    .replace(/^Delivery(?: area)?\s*:\s*/i, '') || null,
            foundingYear: toNumber(clean(tile.find('[data-test="founding-year"]').first().text())),
            employeeCount:
                clean(tile.find('[data-test="employee-count"]').first().text()) ||
                clean(String((node?.numberOfEmployees as { value?: unknown } | undefined)?.value ?? '')) ||
                null,
            description: cleanTeaser(tile.find('[data-test="description"]').first().text()).slice(0, 600) || null,
            products: tile
                .find('[data-test="product-name"]')
                .map((__, entry) => clean($(entry).text()))
                .get()
                .filter(Boolean),
            productCount: toNumber(productCountText),
            logoUrl: absoluteUrl(tile.find(LOGO_SELECTOR).first().attr('src') ?? '') ?? null,
        });
    });

    return cards;
}

export function readResultPage(html: string): ReadResultPage {
    const $ = cheerio.load(html);
    const metadata = organizationsFromMetadata($);
    const companies = readCards($, metadata);

    const totals = $('[data-test="search-results"][total]').first();
    const totalAvailable = toNumber(totals.attr('total'));
    const totalPages = toNumber(totals.attr('totalpages'));

    const hasNextPage =
        totalPages != null ? totalPages > 1 : $('[data-test="pagination-next"]').length > 0;

    return { companies, totalAvailable, totalPages, hasNextPage };
}

/** First structured-data node describing the company on its own page. */
function companyNodeFromMetadata($: cheerio.CheerioAPI): Record<string, unknown> | null {
    let out: Record<string, unknown> | null = null;
    $('script[type="application/ld+json"]').each((_, el) => {
        if (out) return;
        let parsed: unknown;
        try {
            parsed = JSON.parse($(el).text() || '{}');
        } catch {
            return;
        }
        const graph = (parsed as { '@graph'?: unknown[] })['@graph'];
        const nodes = Array.isArray(graph) ? graph : [parsed];
        for (const node of nodes) {
            const type = (node as { '@type'?: string | string[] })['@type'];
            const types = Array.isArray(type) ? type : [type];
            if (types.includes('Organization') || types.includes('LocalBusiness') || types.includes('Corporation')) {
                out = node as Record<string, unknown>;
                return;
            }
        }
    });
    return out;
}

function firstString(value: unknown): string | null {
    if (typeof value === 'string') return clean(value) || null;
    if (Array.isArray(value)) {
        for (const entry of value) {
            const found = firstString(entry);
            if (found) return found;
        }
    }
    return null;
}

function websiteFromMetadata(node: Record<string, unknown> | null): string | null {
    if (!node) return null;
    const sameAs = node.sameAs;
    const candidates = Array.isArray(sameAs) ? sameAs : sameAs ? [sameAs] : [];
    for (const candidate of candidates) {
        const value = typeof candidate === 'string' ? candidate : null;
        if (value && /^https?:\/\//i.test(value) && !socialPlatformFor(value)) return value;
    }
    return null;
}

function imageFromMetadata(node: Record<string, unknown> | null): string | null {
    if (!node) return null;
    const direct = firstString(node.image);
    if (direct && /^https?:\/\//i.test(direct)) return direct;
    const logo = node.logo as { url?: unknown } | string | undefined;
    const logoUrl = typeof logo === 'string' ? logo : firstString((logo as { url?: unknown } | undefined)?.url);
    return logoUrl ?? null;
}

function socialsFromMetadata(node: Record<string, unknown> | null): Record<string, string> {
    const socials: Record<string, string> = {};
    const sameAs = node?.sameAs;
    const candidates = Array.isArray(sameAs) ? sameAs : sameAs ? [sameAs] : [];
    for (const candidate of candidates) {
        if (typeof candidate !== 'string') continue;
        const platform = socialPlatformFor(candidate);
        if (platform && !socials[platform]) socials[platform] = candidate;
    }
    return socials;
}

export function readCompanyPage(html: string, fallbackUrl: string): CompanyProfile {
    const $ = cheerio.load(html);
    const node = companyNodeFromMetadata($);
    const metaAddress = addressFromMetadata(node ?? undefined);

    const displayTitle = clean($('[data-test="company-display-title"]').first().text());
    const headline = clean($('h1').first().text());

    const addressLine = clean($('[data-test="company-address"]').first().text());
    // Trailing postal code, optionally preceded by its country prefix.
    const postalMatch = addressLine.match(/\b(?:[A-Z]{0,2}[-\s]?)(\d{4,6})\b\s*$/);
    const street = addressLine
        ? clean(addressLine.split(',').slice(0, -1).join(',') || addressLine) || null
        : metaAddress.street;
    const city =
        metaAddress.city ??
        (addressLine ? clean(addressLine.split(',').slice(-1)[0] ?? '').replace(postalMatch?.[1] ?? '', '').trim() || null : null);

    const geoNode = node?.geo as { latitude?: unknown; longitude?: unknown } | undefined;
    const lat = typeof geoNode?.latitude === 'number' ? geoNode.latitude : Number(geoNode?.latitude);
    const lng = typeof geoNode?.longitude === 'number' ? geoNode.longitude : Number(geoNode?.longitude);
    const geo: GeoPoint | null =
        Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;

    const contactPoints = Array.isArray(node?.contactPoint)
        ? (node?.contactPoint as Array<Record<string, unknown>>)
        : node?.contactPoint
          ? [node?.contactPoint as Record<string, unknown>]
          : [];
    const phones = [
        ...new Set(
            contactPoints
                .map((entry) => normalizeInternationalPhone(firstString(entry.telephone)))
                .filter((value): value is string => Boolean(value)),
        ),
    ];
    const metaPhone = normalizeInternationalPhone(firstString(node?.telephone));
    if (metaPhone && !phones.includes(metaPhone)) phones.unshift(metaPhone);

    const keywords = Array.isArray(node?.keywords)
        ? (node?.keywords as unknown[]).map((entry) => clean(String(entry))).filter(Boolean)
        : [];

    const website =
        websiteFromMetadata(node) ?? absoluteUrl($('[data-test="company-external-link"]').attr('href') ?? '') ?? null;

    const products = $('[data-test="product-name"]')
        .map((_, el) => clean($(el).text()))
        .get()
        .filter(Boolean);

    const url = fallbackUrl.split('?')[0];
    const catalogMatch = $('a[href*="/companies/"]').first().attr('href');
    const resolvedUrl = firstString(node?.url);

    return {
        name: displayTitle || headline || firstString(node?.name) || 'Unknown',
        companyId: extractCompanyId(resolvedUrl ?? url),
        companyUrl: url,
        resolvedUrl,
        country: clean($('[data-test="company-country"]').first().text()) || null,
        countryCode: metaAddress.countryCode,
        city,
        street,
        postalCode: postalMatch?.[1] ?? metaAddress.postalCode,
        geo,
        phone: phones[0] ?? null,
        phones,
        website,
        socials: { ...socialsFromMetadata(node) },
        supplierTypes: $('[data-test="supplier-type"]')
            .map((_, el) => clean($(el).text()))
            .get()
            .filter(Boolean),
        distributionArea:
            clean($('[data-test="distribution-area"]').first().text())
                .replace(/^Delivery(?: area)?\s*:\s*/i, '') || null,
        foundingYear: toNumber(firstString(node?.foundingDate)),
        employeeCount:
            clean(String((node?.numberOfEmployees as { value?: unknown } | undefined)?.value ?? '')) || null,
        categories: keywords.length
            ? keywords
            : catalogMatch
              ? [clean($(catalogMatch).text())].filter(Boolean)
              : [],
        products,
        productCount: products.length || null,
        description:
            clean($('[data-test="company-description-full"]').first().text()).slice(0, 2000) ||
            firstString(node?.description)?.slice(0, 2000) ||
            null,
        logoUrl:
            absoluteUrl($(LOGO_SELECTOR).first().attr('src') ?? '') ??
            firstString((node?.logo as { url?: unknown } | undefined)?.url),
        imageUrl: imageFromMetadata(node) ?? absoluteUrl($('meta[property="og:image"]').attr('content') ?? ''),
    };
}

/** Result count for one page of a search, used to know when to stop paging. */
export function readTotalPages(html: string): number | null {
    const $ = cheerio.load(html);
    return toNumber($('[data-test="search-results"][total]').first().attr('totalpages'));
}
