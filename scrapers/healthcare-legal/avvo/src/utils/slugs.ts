// ============================================================================
// URL Slugs - Practice area + city/state → list URL
// ============================================================================

import type { StateCode } from '../types.js';

/** City name to slug mapping for common cities */
const CITY_SLUGS: Record<string, string> = {
    'new york': 'new_york',
    'los angeles': 'los_angeles',
    chicago: 'chicago',
    houston: 'houston',
    phoenix: 'phoenix',
    philadelphia: 'philadelphia',
    'san antonio': 'san_antonio',
    'san diego': 'san_diego',
    dallas: 'dallas',
    'san jose': 'san_jose',
    austin: 'austin',
    jacksonville: 'jacksonville',
    'fort worth': 'fort_worth',
    columbus: 'columbus',
    'san francisco': 'san_francisco',
    seattle: 'seattle',
    denver: 'denver',
    washington: 'washington',
    nashville: 'nashville',
    'oklahoma city': 'oklahoma_city',
    'el paso': 'el_paso',
    boston: 'boston',
    portland: 'portland',
    'las vegas': 'las_vegas',
    memphis: 'memphis',
    louisville: 'louisville',
    baltimore: 'baltimore',
    milwaukee: 'milwaukee',
    albuquerque: 'albuquerque',
    tucson: 'tucson',
    fresno: 'fresno',
    sacramento: 'sacramento',
    mesa: 'mesa',
    'kansas city': 'kansas_city',
    atlanta: 'atlanta',
    omaha: 'omaha',
    miami: 'miami',
    minneapolis: 'minneapolis',
    'new orleans': 'new_orleans',
    cleveland: 'cleveland',
    tampa: 'tampa',
    pittsburgh: 'pittsburgh',
    cincinnati: 'cincinnati',
    'st. louis': 'st_louis',
    indianapolis: 'indianapolis',
    detroit: 'detroit',
    raleigh: 'raleigh',
    charlotte: 'charlotte',
    'salt lake city': 'salt_lake_city',
};

/** Convert a city name to a directory URL slug */
export function cityToSlug(city: string): string {
    const lower = city.toLowerCase().trim();
    if (CITY_SLUGS[lower]) return CITY_SLUGS[lower];
    return lower.replace(/\s+/g, '_');
}

/** Convert a practice area to its listing slug */
export function practiceToLawyerSlug(practiceArea: string): string {
    if (practiceArea.endsWith('-lawyer')) return practiceArea;
    return `${practiceArea}-lawyer`;
}

/** Listing URL variants to try, in order of reliability */
export function generateUrlVariants(
    practiceArea: string,
    state?: StateCode,
    city?: string,
): { label: string; url: string }[] {
    const variants: { label: string; url: string }[] = [];
    const lawyerSlug = practiceToLawyerSlug(practiceArea);

    if (city && state) {
        const citySlug = cityToSlug(city);
        const stateLower = state.toLowerCase();

        variants.push({
            label: 'practice-city-state',
            url: `https://www.avvo.com/${lawyerSlug}/${stateLower}/${citySlug}.html`,
        });
        variants.push({
            label: 'practice-state',
            url: `https://www.avvo.com/${lawyerSlug}/${stateLower}.html`,
        });
        variants.push({
            label: 'find-a-lawyer',
            url: `https://www.avvo.com/find-a-lawyer/${practiceArea}/${stateLower}/${citySlug}.html`,
        });
        variants.push({
            label: 'practice-state-city',
            url: `https://www.avvo.com/${lawyerSlug}/${stateLower}/${citySlug}/`,
        });
    } else if (state) {
        variants.push({
            label: 'practice-state',
            url: `https://www.avvo.com/${lawyerSlug}/${state.toLowerCase()}.html`,
        });
    }

    variants.push({
        label: 'practice-national',
        url: `https://www.avvo.com/${lawyerSlug}.html`,
    });

    return variants;
}

/** Internal: next listing depth URL (not user-facing) */
export function buildPaginationUrl(baseUrl: string, page: number): string {
    if (page <= 1) return baseUrl;
    const separator = baseUrl.includes('?') ? '&' : '?';
    return `${baseUrl}${separator}page=${page}`;
}

/** Parse state from a location string (e.g. "Austin, TX" → "TX") */
export function parseStateFromLocation(location: string): StateCode | undefined {
    const match = location.match(/,\s*([A-Za-z]{2})\s*$/);
    return match ? match[1].toUpperCase() : undefined;
}

/** Parse city from a location string (e.g. "Austin, TX" → "austin") */
export function parseCityFromLocation(location: string): string | undefined {
    const parts = location.split(',');
    if (parts.length >= 1) {
        return parts[0].trim().toLowerCase();
    }
    return undefined;
}
