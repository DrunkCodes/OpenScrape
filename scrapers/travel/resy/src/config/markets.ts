/**
 * Market resolution.
 *
 * Turns a human market string ("New York, NY", "nyc", "los-angeles") or a
 * lat/lng pair into a stable market descriptor used to scope collection:
 * a short market code, a display label, and a center point.
 *
 * A curated table keeps common metros stable and predictable. Unknown strings
 * are still supported through explicit coordinates, or by matching the text
 * against the market fields carried on each collected row.
 */

export interface MarketEntry {
    /** Short market code, e.g. "ny". */
    code: string;
    /** Display locality, e.g. "New York". */
    locality: string;
    region: string;
    /** ISO country code. */
    country: string;
    lat: number;
    lng: number;
}

export interface ResolvedMarket {
    code: string | null;
    locality: string | null;
    region: string | null;
    country: string | null;
    lat: number;
    lng: number;
    /** "coordinates" when the caller supplied lat/lng, otherwise "table". */
    source: 'coordinates' | 'table';
    /** Human label echoed into every row. */
    label: string;
}

export const MARKET_TABLE: MarketEntry[] = [
    // --- United States ---
    { code: 'ny', locality: 'New York', region: 'NY', country: 'US', lat: 40.7128, lng: -74.006 },
    { code: 'los-angeles', locality: 'Los Angeles', region: 'CA', country: 'US', lat: 34.0522, lng: -118.2437 },
    { code: 'chicago', locality: 'Chicago', region: 'IL', country: 'US', lat: 41.8781, lng: -87.6298 },
    { code: 'san-francisco', locality: 'San Francisco', region: 'CA', country: 'US', lat: 37.7749, lng: -122.4194 },
    { code: 'miami', locality: 'Miami', region: 'FL', country: 'US', lat: 25.7617, lng: -80.1918 },
    { code: 'washington-dc', locality: 'Washington', region: 'DC', country: 'US', lat: 38.9072, lng: -77.0369 },
    { code: 'boston', locality: 'Boston', region: 'MA', country: 'US', lat: 42.3601, lng: -71.0589 },
    { code: 'philadelphia', locality: 'Philadelphia', region: 'PA', country: 'US', lat: 39.9526, lng: -75.1652 },
    { code: 'seattle', locality: 'Seattle', region: 'WA', country: 'US', lat: 47.6062, lng: -122.3321 },
    { code: 'austin', locality: 'Austin', region: 'TX', country: 'US', lat: 30.2672, lng: -97.7431 },
    { code: 'portland', locality: 'Portland', region: 'OR', country: 'US', lat: 45.5152, lng: -122.6784 },
    { code: 'denver', locality: 'Denver', region: 'CO', country: 'US', lat: 39.7392, lng: -104.9903 },
    { code: 'atlanta', locality: 'Atlanta', region: 'GA', country: 'US', lat: 33.749, lng: -84.388 },
    { code: 'dallas', locality: 'Dallas', region: 'TX', country: 'US', lat: 32.7767, lng: -96.797 },
    { code: 'houston', locality: 'Houston', region: 'TX', country: 'US', lat: 29.7604, lng: -95.3698 },
    { code: 'nashville', locality: 'Nashville', region: 'TN', country: 'US', lat: 36.1627, lng: -86.7816 },
    { code: 'new-orleans', locality: 'New Orleans', region: 'LA', country: 'US', lat: 29.9511, lng: -90.0715 },
    { code: 'phoenix', locality: 'Phoenix', region: 'AZ', country: 'US', lat: 33.4484, lng: -112.074 },
    { code: 'detroit', locality: 'Detroit', region: 'MI', country: 'US', lat: 42.3314, lng: -83.0458 },
    { code: 'minneapolis', locality: 'Minneapolis', region: 'MN', country: 'US', lat: 44.9778, lng: -93.265 },
    { code: 'san-diego', locality: 'San Diego', region: 'CA', country: 'US', lat: 32.7157, lng: -117.1611 },
    { code: 'las-vegas', locality: 'Las Vegas', region: 'NV', country: 'US', lat: 36.1699, lng: -115.1398 },
    { code: 'charlotte', locality: 'Charlotte', region: 'NC', country: 'US', lat: 35.2271, lng: -80.8431 },
    { code: 'raleigh', locality: 'Raleigh', region: 'NC', country: 'US', lat: 35.7796, lng: -78.6382 },
    { code: 'san-jose', locality: 'San Jose', region: 'CA', country: 'US', lat: 37.3382, lng: -121.8863 },
    { code: 'sacramento', locality: 'Sacramento', region: 'CA', country: 'US', lat: 38.5816, lng: -121.4944 },
    { code: 'pittsburgh', locality: 'Pittsburgh', region: 'PA', country: 'US', lat: 40.4406, lng: -79.9959 },
    { code: 'columbus', locality: 'Columbus', region: 'OH', country: 'US', lat: 39.9612, lng: -82.9988 },
    { code: 'indianapolis', locality: 'Indianapolis', region: 'IN', country: 'US', lat: 39.7684, lng: -86.1581 },
    { code: 'kansas-city', locality: 'Kansas City', region: 'MO', country: 'US', lat: 39.0997, lng: -94.5786 },
    { code: 'st-louis', locality: 'St. Louis', region: 'MO', country: 'US', lat: 38.627, lng: -90.1994 },
    { code: 'salt-lake-city', locality: 'Salt Lake City', region: 'UT', country: 'US', lat: 40.7608, lng: -111.891 },
    { code: 'honolulu', locality: 'Honolulu', region: 'HI', country: 'US', lat: 21.3069, lng: -157.8583 },
    { code: 'tampa', locality: 'Tampa', region: 'FL', country: 'US', lat: 27.9506, lng: -82.4572 },
    { code: 'orlando', locality: 'Orlando', region: 'FL', country: 'US', lat: 28.5383, lng: -81.3792 },
    { code: 'jacksonville', locality: 'Jacksonville', region: 'FL', country: 'US', lat: 30.3322, lng: -81.6557 },
    { code: 'memphis', locality: 'Memphis', region: 'TN', country: 'US', lat: 35.1495, lng: -90.049 },
    { code: 'milwaukee', locality: 'Milwaukee', region: 'WI', country: 'US', lat: 43.0389, lng: -87.9065 },
    { code: 'albuquerque', locality: 'Albuquerque', region: 'NM', country: 'US', lat: 35.0844, lng: -106.6504 },
    { code: 'tucson', locality: 'Tucson', region: 'AZ', country: 'US', lat: 32.2226, lng: -110.9747 },
    { code: 'omaha', locality: 'Omaha', region: 'NE', country: 'US', lat: 41.2565, lng: -95.9345 },
    { code: 'bridgehampton', locality: 'Bridgehampton', region: 'NY', country: 'US', lat: 40.9376, lng: -72.3004 },

    // --- Canada ---
    { code: 'toronto', locality: 'Toronto', region: 'ON', country: 'CA', lat: 43.6532, lng: -79.3832 },
    { code: 'montreal', locality: 'Montreal', region: 'QC', country: 'CA', lat: 45.5017, lng: -73.5673 },
    { code: 'vancouver', locality: 'Vancouver', region: 'BC', country: 'CA', lat: 49.2827, lng: -123.1207 },
    { code: 'calgary', locality: 'Calgary', region: 'AB', country: 'CA', lat: 51.0447, lng: -114.0719 },
    { code: 'ottawa', locality: 'Ottawa', region: 'ON', country: 'CA', lat: 45.4215, lng: -75.6972 },
    { code: 'edmonton', locality: 'Edmonton', region: 'AB', country: 'CA', lat: 53.5461, lng: -113.4938 },
    { code: 'halifax', locality: 'Halifax', region: 'NS', country: 'CA', lat: 44.6488, lng: -63.5752 },
    { code: 'quebec-city', locality: 'Quebec City', region: 'QC', country: 'CA', lat: 46.8139, lng: -71.208 },
    { code: 'victoria', locality: 'Victoria', region: 'BC', country: 'CA', lat: 48.4284, lng: -123.3656 },
    { code: 'winnipeg', locality: 'Winnipeg', region: 'MB', country: 'CA', lat: 49.8951, lng: -97.1384 },

    // --- United Kingdom & Europe ---
    { code: 'london', locality: 'London', region: 'ENG', country: 'GB', lat: 51.5074, lng: -0.1278 },
    { code: 'amsterdam', locality: 'Amsterdam', region: 'NH', country: 'NL', lat: 52.3676, lng: 4.9041 },
    { code: 'paris', locality: 'Paris', region: 'IDF', country: 'FR', lat: 48.8566, lng: 2.3522 },
    { code: 'madrid', locality: 'Madrid', region: 'MD', country: 'ES', lat: 40.4168, lng: -3.7038 },
    { code: 'barcelona', locality: 'Barcelona', region: 'CT', country: 'ES', lat: 41.3874, lng: 2.1686 },
    { code: 'ibiza', locality: 'Ibiza', region: 'IB', country: 'ES', lat: 38.9067, lng: 1.4206 },

    // --- Mexico ---
    { code: 'mexico-city', locality: 'Mexico City', region: 'CDMX', country: 'MX', lat: 19.4326, lng: -99.1332 },
    { code: 'cancun', locality: 'Cancún', region: 'ROO', country: 'MX', lat: 21.1619, lng: -86.8515 },
];

/** Aliases: lower-cased input -> canonical locality name. */
const MARKET_ALIASES: Record<string, string> = {
    'new york': 'New York',
    'new york city': 'New York',
    nyc: 'New York',
    ny: 'New York',
    manhattan: 'New York',
    brooklyn: 'New York',
    'los angeles': 'Los Angeles',
    la: 'Los Angeles',
    chicago: 'Chicago',
    'san francisco': 'San Francisco',
    sf: 'San Francisco',
    'bay area': 'San Francisco',
    miami: 'Miami',
    'washington dc': 'Washington',
    'washington, dc': 'Washington',
    dc: 'Washington',
    boston: 'Boston',
    philadelphia: 'Philadelphia',
    philly: 'Philadelphia',
    seattle: 'Seattle',
    austin: 'Austin',
    portland: 'Portland',
    denver: 'Denver',
    atlanta: 'Atlanta',
    dallas: 'Dallas',
    houston: 'Houston',
    nashville: 'Nashville',
    'new orleans': 'New Orleans',
    phoenix: 'Phoenix',
    detroit: 'Detroit',
    minneapolis: 'Minneapolis',
    'san diego': 'San Diego',
    'las vegas': 'Las Vegas',
    vegas: 'Las Vegas',
    charlotte: 'Charlotte',
    raleigh: 'Raleigh',
    'san jose': 'San Jose',
    sacramento: 'Sacramento',
    pittsburgh: 'Pittsburgh',
    columbus: 'Columbus',
    indianapolis: 'Indianapolis',
    'kansas city': 'Kansas City',
    'st louis': 'St. Louis',
    'st. louis': 'St. Louis',
    'salt lake city': 'Salt Lake City',
    honolulu: 'Honolulu',
    tampa: 'Tampa',
    orlando: 'Orlando',
    jacksonville: 'Jacksonville',
    memphis: 'Memphis',
    milwaukee: 'Milwaukee',
    albuquerque: 'Albuquerque',
    tucson: 'Tucson',
    omaha: 'Omaha',
    bridgehampton: 'Bridgehampton',
    'the hamptons': 'Bridgehampton',
    toronto: 'Toronto',
    montreal: 'Montreal',
    vancouver: 'Vancouver',
    calgary: 'Calgary',
    ottawa: 'Ottawa',
    edmonton: 'Edmonton',
    halifax: 'Halifax',
    'quebec city': 'Quebec City',
    quebec: 'Quebec City',
    victoria: 'Victoria',
    winnipeg: 'Winnipeg',
    london: 'London',
    amsterdam: 'Amsterdam',
    paris: 'Paris',
    madrid: 'Madrid',
    barcelona: 'Barcelona',
    ibiza: 'Ibiza',
    'mexico city': 'Mexico City',
    'cdmx': 'Mexico City',
    cancun: 'Cancún',
    'cancún': 'Cancún',
};

function normalize(value: string): string {
    return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Resolve a market string or coordinates into a market descriptor.
 * Returns `null` when the string is not in the table — callers then fall back
 * to matching the market fields carried on each collected row.
 */
export function resolveMarket(opts: {
    location?: string | null;
    lat?: number | null;
    lng?: number | null;
}): ResolvedMarket | null {
    const { lat, lng, location } = opts;

    if (lat != null && lng != null && Number.isFinite(lat) && Number.isFinite(lng)) {
        return {
            code: null,
            locality: location?.trim() ? location.trim().split(',')[0].trim() : null,
            region: null,
            country: null,
            lat,
            lng,
            source: 'coordinates',
            label: location?.trim() || `lat,long ${lat.toFixed(4)},${lng.toFixed(4)}`,
        };
    }

    if (!location || !location.trim()) return null;

    const parts = normalize(location).split(',');
    const localityRaw = parts[0];
    const region = parts[1]?.trim().toUpperCase() || null;
    const lookup = MARKET_ALIASES[localityRaw] ?? MARKET_TABLE.find((m) => normalize(m.locality) === localityRaw)?.locality;

    const candidates = lookup
        ? MARKET_TABLE.filter((m) => normalize(m.locality) === normalize(lookup))
        : MARKET_TABLE.filter((m) => normalize(m.code) === localityRaw);
    if (!candidates.length) return null;

    const match = (region && candidates.find((m) => m.region === region)) || candidates[0];
    return {
        code: match.code,
        locality: match.locality,
        region: match.region,
        country: match.country,
        lat: match.lat,
        lng: match.lng,
        source: 'table',
        label: `${match.locality}, ${match.region}, ${match.country}`,
    };
}

/** Case-insensitive text match used to scope rows to a requested market. */
export function marketMatches(
    row: { city: string | null; region: string | null; countryCode: string | null; neighborhood: string | null },
    market: ResolvedMarket,
): boolean {
    if (!market.locality) return true;
    const wantsNeighborhood = market.region == null && market.locality.length > 0;
    const needle = normalize(market.locality);
    const haystack = [row.city, row.neighborhood, row.region, row.countryCode]
        .filter(Boolean)
        .map((v) => normalize(String(v)));
    if (haystack.some((v) => v === needle || v.includes(needle))) return true;
    // Some rows carry a locality that differs from the requested label only by case.
    if (wantsNeighborhood) return haystack.some((v) => needle.includes(v));
    return false;
}
