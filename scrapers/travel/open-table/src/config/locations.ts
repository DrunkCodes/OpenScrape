/**
 * User-facing location → market coordinates / identifier.
 *
 * Users only pick a city or paste a place name. This table resolves common
 * markets to the coordinates/labels used by the search feature. Unknown cities
 * are kept as a free-text boost so any market can still be searched.
 */

export interface ResolvedLocation {
    metroId?: number;
    latitude?: number;
    longitude?: number;
    label: string;
}

const LOCATION_TABLE: Array<{ match: RegExp; loc: ResolvedLocation }> = [
    // US
    { match: /\b(new york|nyc|manhattan|brooklyn)\b/i, loc: { metroId: 8, latitude: 40.7128, longitude: -74.006, label: 'New York' } },
    { match: /\b(los angeles|l\.?a\.?)\b/i, loc: { metroId: 4, latitude: 34.0522, longitude: -118.2437, label: 'Los Angeles' } },
    { match: /\bchicago\b/i, loc: { metroId: 11, latitude: 41.8781, longitude: -87.6298, label: 'Chicago' } },
    { match: /\b(san francisco|sf bay)\b/i, loc: { metroId: 41, latitude: 37.7749, longitude: -122.4194, label: 'San Francisco' } },
    { match: /\bmiami\b/i, loc: { metroId: 13, latitude: 25.7617, longitude: -80.1918, label: 'Miami' } },
    { match: /\bboston\b/i, loc: { metroId: 9, latitude: 42.3601, longitude: -71.0589, label: 'Boston' } },
    { match: /\bseattle\b/i, loc: { metroId: 87, latitude: 47.6062, longitude: -122.3321, label: 'Seattle' } },
    { match: /\bphiladelphia\b/i, loc: { metroId: 28, latitude: 39.9526, longitude: -75.1652, label: 'Philadelphia' } },
    { match: /\bdallas\b/i, loc: { metroId: 31, latitude: 32.7767, longitude: -96.797, label: 'Dallas' } },
    { match: /\bhouston\b/i, loc: { metroId: 35, latitude: 29.7604, longitude: -95.3698, label: 'Houston' } },
    { match: /\batlanta\b/i, loc: { metroId: 14, latitude: 33.749, longitude: -84.388, label: 'Atlanta' } },
    { match: /\bdenver\b/i, loc: { metroId: 58, latitude: 39.7392, longitude: -104.9903, label: 'Denver' } },
    { match: /\bportland\b/i, loc: { metroId: 89, latitude: 45.5152, longitude: -122.6784, label: 'Portland' } },
    { match: /\blas vegas\b/i, loc: { metroId: 84, latitude: 36.1699, longitude: -115.1398, label: 'Las Vegas' } },
    { match: /\baustin\b/i, loc: { metroId: 176, latitude: 30.2672, longitude: -97.7431, label: 'Austin' } },
    { match: /\bnashville\b/i, loc: { metroId: 189, latitude: 36.1627, longitude: -86.7816, label: 'Nashville' } },
    { match: /\b(san diego|sandiego)\b/i, loc: { metroId: 18, latitude: 32.7157, longitude: -117.1611, label: 'San Diego' } },
    { match: /\bwashington\b/i, loc: { metroId: 12, latitude: 38.9072, longitude: -77.0369, label: 'Washington DC' } },
    { match: /\b(new orleans|nola)\b/i, loc: { metroId: 142, latitude: 29.9511, longitude: -90.0715, label: 'New Orleans' } },
    { match: /\bhonolulu\b/i, loc: { metroId: 200, latitude: 21.3069, longitude: -157.8583, label: 'Honolulu' } },
    // CA / UK / EU
    { match: /\btoronto\b/i, loc: { metroId: 5, latitude: 43.6532, longitude: -79.3832, label: 'Toronto' } },
    { match: /\bvancouver\b/i, loc: { metroId: 7, latitude: 49.2827, longitude: -123.1207, label: 'Vancouver' } },
    { match: /\bmontreal\b/i, loc: { metroId: 6, latitude: 45.5017, longitude: -73.5673, label: 'Montreal' } },
    { match: /\blondon\b/i, loc: { metroId: 72, latitude: 51.5074, longitude: -0.1278, label: 'London' } },
    { match: /\bparis\b/i, loc: { latitude: 48.8566, longitude: 2.3522, label: 'Paris' } },
];

/**
 * Resolve a free-text location into search parameters.
 * Returns a label-only result for unknown markets so the term can be boosted.
 */
export function resolveLocation(rawLocation: string): ResolvedLocation {
    const raw = rawLocation.trim();
    if (!raw) return { label: '' };
    for (const row of LOCATION_TABLE) {
        if (row.match.test(raw)) return { ...row.loc };
    }
    return { label: raw };
}

/** Default market used when a task omits a location. */
export function defaultUsLocation(): ResolvedLocation {
    return { metroId: 8, latitude: 40.7128, longitude: -74.006, label: 'New York' };
}
