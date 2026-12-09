import type { OpeningHours } from '../types.js';
import type { RawMqNode } from '../utils/mapquestClient.js';

/** Structured business facts extracted from a business page. */
export interface RawMqFacts {
    name: string | null;
    addressLine: string | null;
    city: string | null;
    state: string | null;
    postalCode: string | null;
    country: string | null;
    phone: string | null;
    website: string | null;
    rating: number | null;
    reviewCount: number | null;
    ratingProvider: string | null;
    openingHours: OpeningHours | null;
}

function cleanText(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    const text = value.replace(/\s+/g, ' ').trim();
    return text || null;
}

function stripHtml(value: string): string {
    return value.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
}

function collectJsonLdBlocks(html: string): unknown[] {
    const blocks: unknown[] = [];
    const pattern = /<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi;
    for (const match of html.matchAll(pattern)) {
        try {
            blocks.push(JSON.parse(match[1]));
        } catch {
            // Ignore non-JSON script bodies.
        }
    }
    return blocks;
}

function asArray<T>(value: T | T[] | undefined | null): T[] {
    if (Array.isArray(value)) return value;
    if (value === undefined || value === null) return [];
    return [value];
}

const DAY_SHORT: Record<string, string> = {
    mo: 'Monday',
    tu: 'Tuesday',
    we: 'Wednesday',
    th: 'Thursday',
    fr: 'Friday',
    sa: 'Saturday',
    su: 'Sunday',
};

function expandDays(dayField: unknown): string[] {
    const days: string[] = [];
    for (const entry of asArray<string>(dayField as string | string[])) {
        // Values may be full identifiers (e.g. https://schema.org/Tuesday).
        const text = String(entry ?? '').split('/').pop() ?? '';
        const short = text.slice(-2).toLowerCase();
        if (DAY_SHORT[short]) {
            days.push(DAY_SHORT[short]);
            continue;
        }
        // Handle ranges like "Mo-Fr".
        const range = /^([A-Za-z]{2})-([A-Za-z]{2})$/.exec(text.trim());
        if (range) {
            const order = ['mo', 'tu', 'we', 'th', 'fr', 'sa', 'su'];
            const from = order.indexOf(range[1].toLowerCase());
            const to = order.indexOf(range[2].toLowerCase());
            if (from >= 0 && to >= 0 && to >= from) {
                for (let i = from; i <= to; i += 1) days.push(DAY_SHORT[order[i]]);
            }
            continue;
        }
        const full = text.trim().toLowerCase();
        const match = Object.values(DAY_SHORT).find((day) => day.toLowerCase() === full);
        if (match) days.push(match);
    }
    return days;
}

/** Normalizes opening-hours specifications into a simple day map. */
export function extractOpeningHours(spec: unknown): OpeningHours | null {
    const hours: OpeningHours = {};
    for (const entry of asArray(spec as Record<string, unknown> | string)) {
        if (typeof entry === 'string') {
            // Compact form: "Mo-Fr 09:00-17:00".
            const match = /^([A-Za-z,-]+)\s+(\d{1,2}:\d{2}\s*-\s*\d{1,2}:\d{2}(?:\s*,\s*\d{1,2}:\d{2}\s*-\s*\d{1,2}:\d{2})*)$/.exec(
                entry.trim(),
            );
            if (!match) continue;
            for (const day of expandDays(match[1])) hours[day] = match[2].replace(/\s+/g, '');
            continue;
        }
        if (typeof entry !== 'object' || entry === null) continue;
        const record = entry as Record<string, unknown>;
        const days = expandDays(record.dayOfWeek ?? record.day);
        if (!days.length) continue;
        const opens = cleanText(record.opens);
        const closes = cleanText(record.closes);
        if (!opens || !closes) continue;
        for (const day of days) hours[day] = `${opens}-${closes}`;
    }
    return Object.keys(hours).length ? hours : null;
}

/** Business website from structured facts, falling back to outbound links. */
function extractWebsite(html: string, sameAs: unknown): string | null {
    const social = /(facebook\.com|instagram\.com|twitter\.com|x\.com|linkedin\.com|youtube\.com|pinterest\.com|yelp\.com|tripadvisor\.com)/i;
    for (const candidate of asArray<string>(sameAs as string | string[])) {
        const href = String(candidate ?? '').trim();
        if (!/^https?:\/\//i.test(href) || social.test(href)) continue;
        try {
            const url = new URL(href);
            if (url.hostname && !/mapquest\.com$/i.test(url.hostname)) return href;
        } catch {
            // Ignore malformed links.
        }
    }

    const anchorPattern = /<a\b[^>]*href="(https?:\/\/[^"]+)"[^>]*>([\s\S]{0,120}?)<\/a>/gi;
    const skip = /(mapquest\.com|yelp\.com|facebook\.com|instagram\.com|twitter\.com|x\.com|linkedin\.com|youtube\.com|pinterest\.com|google\.com|mqcdn\.com|newrelic\.com|fonts\.googleapis|w3\.org|schema\.org)/i;
    for (const match of html.matchAll(anchorPattern)) {
        const href = match[1];
        if (skip.test(href)) continue;
        const label = stripHtml(match[2]).toLowerCase();
        if (label.includes('website') || label.includes('visit') || label.includes('homepage') || label === '') {
            try {
                const url = new URL(href);
                if (url.protocol === 'http:' || url.protocol === 'https:') return href;
            } catch {
                // Ignore malformed links.
            }
        }
    }
    return null;
}

/**
 * Extracts structured business facts from a business page. Returns null when
 * the page carries no recognizable business data.
 */
export function parsePlacePage(html: string): RawMqFacts | null {
    for (const block of collectJsonLdBlocks(html)) {
        for (const item of asArray(block as Record<string, unknown>)) {
            if (typeof item !== 'object' || item === null) continue;
            const record = item as Record<string, unknown>;
            const type = String(record['@type'] ?? '');
            if (!/localbusiness|store|restaurant|hotel|place/i.test(type)) continue;

            const address = (record.address ?? {}) as Record<string, unknown>;
            const rating = (record.aggregateRating ?? {}) as Record<string, unknown>;
            const phone = cleanText(record.telephone);
            const ratingValue =
                typeof rating.ratingValue === 'number'
                    ? rating.ratingValue
                    : Number.parseFloat(String(rating.ratingValue ?? ''));
            const reviewCountRaw = rating.reviewCount ?? rating.ratingCount;

            return {
                name: cleanText(record.name),
                addressLine: cleanText(address.streetAddress),
                city: cleanText(address.addressLocality),
                state: cleanText(address.addressRegion),
                postalCode: cleanText(address.postalCode),
                country: cleanText(address.addressCountry),
                phone,
                website: extractWebsite(html, record.sameAs),
                rating: Number.isFinite(ratingValue) ? ratingValue : null,
                reviewCount:
                    typeof reviewCountRaw === 'number'
                        ? reviewCountRaw
                        : Number.isFinite(Number.parseInt(String(reviewCountRaw ?? ''), 10))
                          ? Number.parseInt(String(reviewCountRaw), 10)
                          : null,
                ratingProvider: null,
                openingHours: extractOpeningHours(record.openingHours ?? record.openingHoursSpecification),
            };
        }
    }
    return null;
}

export function extractStructuredAddress(facts: RawMqFacts | null): {
    addressLine: string | null;
    city: string | null;
    state: string | null;
    postalCode: string | null;
    country: string | null;
} {
    return {
        addressLine: facts?.addressLine ?? null,
        city: facts?.city ?? null,
        state: facts?.state ?? null,
        postalCode: facts?.postalCode ?? null,
        country: facts?.country ?? null,
    };
}

/** Category labels carried by a search card. */
export function categoriesOf(node: RawMqNode): { category: string; all: string[] } {
    const all = Array.isArray(node.categories) ? node.categories.filter(Boolean) : [];
    const category = node.primaryCategory ?? all[0] ?? '';
    return { category, all };
}
