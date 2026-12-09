import type { OpeningHours } from '../types.js';

/** Shape of the JSON blob embedded in `data-entity` attributes of local search results. */
export interface RawBingEntity {
    geometryType?: number;
    geometry?: {
        x?: number;
        y?: number;
        bounds?: number[];
    };
    entity?: {
        title?: string;
        id?: string;
        address?: string;
        imageUrl?: string;
        primaryCategoryPath?: string;
        primaryCategoryName?: string;
        primaryStyleCategory?: string;
        entryName?: string;
        phone?: string;
        website?: string;
        ratingValue?: number;
        ratingCount?: string | number;
        ratingSourceName?: string;
        openStatus?: string;
        openHoursText?: string;
        permanentlyClosedText?: string;
    };
}

/** Shape of the JSON blob embedded in `data-facts` of the entity detail card. */
export interface RawBingFacts {
    addressFields?: {
        addressLine?: string;
        city?: string;
        stateMunicipality?: string;
        country?: string;
        postalCode?: string;
        neighborhood?: string;
        formattedAddress?: string;
    };
    openHours?: Array<{
        day?: string;
        hoursRanges?: Array<{ start?: string; end?: string }>;
    }>;
    feedbackMetaData?: {
        PrimaryCategory?: string;
        Categories?: string[];
    };
    languageCultureName?: string;
}

function decodeHtmlEntities(text: string): string {
    return text
        .replace(/&quot;/g, '"')
        .replace(/&#0?39;|&apos;|&#x27;/g, "'")
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&nbsp;/g, ' ')
        .replace(/&amp;/g, '&');
}

function parseEmbeddedJson<T>(attributeValue: string): T | null {
    try {
        const decoded = decodeHtmlEntities(attributeValue);
        return JSON.parse(decoded) as T;
    } catch {
        return null;
    }
}

export interface ParsedSearchItem {
    raw: RawBingEntity;
    facts: RawBingFacts | null;
}

/**
 * Extracts every local business from a Bing Maps overlay/local-search HTML page.
 * Each result lives in a `data-entity="..."` attribute holding an HTML-escaped JSON blob.
 */
export function parseSearchPage(html: string): ParsedSearchItem[] {
    const items: ParsedSearchItem[] = [];
    const anchorRegex = /<a\b[^>]*?\bdata-entity="([^"]*)"[^>]*>/g;
    const factsRegex = /data-facts="([^"]*)"/g;

    const factMatches: RawBingFacts[] = [];
    for (const match of html.matchAll(factsRegex)) {
        const facts = parseEmbeddedJson<RawBingFacts>(match[1]);
        if (facts) factMatches.push(facts);
    }

    for (const match of html.matchAll(anchorRegex)) {
        const raw = parseEmbeddedJson<RawBingEntity>(match[1]);
        if (!raw?.entity || !raw.entity.id) continue;

        let facts: RawBingFacts | null = null;
        if (factMatches.length) {
            const sameAddress = factMatches.find((f) => {
                const line = f.addressFields?.addressLine ?? '';
                return line && raw.entity?.address?.includes(line);
            });
            facts = sameAddress ?? factMatches[0];
        }

        items.push({ raw, facts });
    }

    return items;
}

export interface ParsedDetailCard {
    facts: RawBingFacts | null;
    /** The business resolved for this query, when the card carries one. */
    entity: RawBingEntity | null;
}

/**
 * Extracts the business listing embedded in an entity detail card. The card
 * carries the same listing payload as a search result — contact details,
 * rating, category and coordinates included.
 *
 * `preferredId` (when supplied) wins even if a richer blob is present.
 */
export function parseDetailEntity(html: string, preferredId?: string | null): RawBingEntity | null {
    let richest: RawBingEntity | null = null;

    for (const match of html.matchAll(/data-entity="([^"]*)"/g)) {
        const raw = parseEmbeddedJson<RawBingEntity>(match[1]);
        if (!raw?.entity?.id) continue;

        if (preferredId && raw.entity.id === preferredId) return raw;

        const isRich =
            Boolean(raw.entity.phone) || Boolean(raw.entity.website) || raw.entity.ratingValue !== undefined;
        if (isRich) return raw;
        richest ??= raw;
    }

    return richest;
}

/** Extracts the `data-facts` JSON and the resolved business from a detail card. */
export function parseInfobox(html: string, preferredId?: string | null): ParsedDetailCard {
    const match = /data-facts="([^"]*)"/.exec(html);
    return {
        facts: match ? parseEmbeddedJson<RawBingFacts>(match[1]) : null,
        entity: parseDetailEntity(html, preferredId),
    };
}

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

function formatTime(hhmmss: string | undefined): string {
    if (!hhmmss) return '';
    const parts = hhmmss.split(':');
    const h = Number.parseInt(parts[0] ?? '', 10);
    const m = parts[1] ?? '00';
    if (!Number.isFinite(h)) return hhmmss;
    return `${String(h).padStart(2, '0')}:${m}`;
}

/** Normalizes the raw weekly hours into a simple map, e.g. { Monday: "08:00-18:00" }. */
export function extractOpeningHours(facts: RawBingFacts | null): OpeningHours | null {
    if (!facts?.openHours?.length) return null;
    const hours: OpeningHours = {};
    for (const entry of facts.openHours) {
        const day = entry.day ?? '';
        if (!day) continue;
        const ranges = (entry.hoursRanges ?? [])
            .map((range) => {
                const start = formatTime(range.start);
                const end = formatTime(range.end);
                return start && end ? `${start}-${end}` : '';
            })
            .filter(Boolean);
        if (ranges.length) hours[day] = ranges.join(', ');
    }
    return Object.keys(hours).length ? hours : null;
}

export function extractStructuredAddress(facts: RawBingFacts | null): {
    addressLine: string | null;
    city: string | null;
    state: string | null;
    postalCode: string | null;
    country: string | null;
} {
    const fields = facts?.addressFields;
    return {
        addressLine: fields?.addressLine?.trim() || null,
        city: fields?.city?.trim() || null,
        state: fields?.stateMunicipality?.trim() || null,
        postalCode: fields?.postalCode?.trim() || null,
        country: fields?.country?.trim() || null,
    };
}

export { DAYS };
