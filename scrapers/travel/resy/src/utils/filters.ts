import type { NormalizedInput, VenueRecord } from '../types.js';

function normalize(value: string): string {
    return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

/** Keyword match across the fields users think in: name, cuisine, neighborhood, city. */
export function keywordMatches(record: VenueRecord, keyword: string): boolean {
    const needle = normalize(keyword);
    if (!needle) return true;
    const haystack = [
        record.name,
        record.cuisine,
        record.neighborhood,
        record.city,
        record.region,
        record.collections.join(' '),
    ]
        .filter(Boolean)
        .map((value) => normalize(String(value)))
        .join(' | ');
    return haystack.includes(needle);
}

/** Catalog-scan scoping filters (country / region / city) applied to collected rows. */
export function catalogMatches(record: VenueRecord, input: NormalizedInput): boolean {
    if (input.catalogCountries.length) {
        const country = (record.countryCode ?? '').toUpperCase();
        const countryName = (record.country ?? '').toLowerCase();
        const ok = input.catalogCountries.some((wanted) => {
            const needle = wanted.trim().toUpperCase();
            if (!needle) return true;
            return country === needle || countryName.includes(needle.toLowerCase());
        });
        if (!ok) return false;
    }

    if (input.catalogRegions.length) {
        const haystack = [record.region, record.city, record.neighborhood]
            .filter(Boolean)
            .map((value) => normalize(String(value)))
            .join(' ');
        const ok = input.catalogRegions.some((wanted) => haystack.includes(normalize(wanted)));
        if (!ok) return false;
    }

    if (input.catalogCities.length) {
        const haystack = [record.city, record.neighborhood]
            .filter(Boolean)
            .map((value) => normalize(String(value)))
            .join(' ');
        const ok = input.catalogCities.some((wanted) => haystack.includes(normalize(wanted)));
        if (!ok) return false;
    }

    if (input.catalogKeyword && !keywordMatches(record, input.catalogKeyword)) return false;

    return true;
}
