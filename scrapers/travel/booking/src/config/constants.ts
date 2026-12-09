/** Endpoints, page markers, defaults and destination reference data. */

export const BASE_URL = 'https://www.booking.com';

/** Data-bearing script marker used on destination pages. */
export const STORE_DATA_MARKER = 'data-capla-store-data="apollo"';

/** Marker present on the interstitial challenge page. */
export const CHALLENGE_MARKER = 'challenge.js';
/** A redirected scope page (used to detect an unresolved destination). */
export const SCOPE_FALLBACK_SEGMENT = '/country/';

/** Anything smaller than this is treated as an incomplete response. */
export const MIN_VALID_HTML = 12_000;

export const DEFAULT_TIMEOUT_MS = 25_000;
export const MAX_RETRIES = 6;
/** Destinations processed in parallel during discovery. */
export const DESTINATION_CONCURRENCY = 4;
/**
 * Delay before a retry attempt: base delay + attempt-scaled extra, plus a
 * random jitter so parallel workers don't retry in lockstep.
 */
export function retryDelayMs(attempt: number): number {
    const base = 400 + attempt * 250;
    const jitter = Math.floor(Math.random() * 300);
    return base + jitter; 
}
export const USER_AGENT =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

export const DEFAULTS = {
    maxItems: 1000,
    includeMarketBreakdown: false,
} as const;

export const MAX_ITEMS_CAP = 1_000_000;

/** Country names (and short forms) mapped to their ISO country code. */
export const COUNTRY_NAME_TO_CODE: Record<string, string> = {
    portugal: 'pt',
    spain: 'es',
    france: 'fr',
    italy: 'it',
    germany: 'de',
    netherlands: 'nl',
    'united kingdom': 'gb',
    uk: 'gb',
    england: 'gb',
    scotland: 'gb',
    wales: 'gb',
    ireland: 'ie',
    'united states': 'us',
    usa: 'us',
    'united states of america': 'us',
    canada: 'ca',
    mexico: 'mx',
    brazil: 'br',
    argentina: 'ar',
    chile: 'cl',
    colombia: 'co',
    peru: 'pe',
    japan: 'jp',
    china: 'cn',
    'hong kong': 'hk',
    'south korea': 'kr',
    korea: 'kr',
    singapore: 'sg',
    thailand: 'th',
    indonesia: 'id',
    malaysia: 'my',
    philippines: 'ph',
    vietnam: 'vn',
    india: 'in',
    australia: 'au',
    'new zealand': 'nz',
    'united arab emirates': 'ae',
    uae: 'ae',
    qatar: 'qa',
    'saudi arabia': 'sa',
    turkey: 'tr',
    'czech republic': 'cz',
    czechia: 'cz',
    austria: 'at',
    belgium: 'be',
    switzerland: 'ch',
    greece: 'gr',
    hungary: 'hu',
    poland: 'pl',
    sweden: 'se',
    norway: 'no',
    denmark: 'dk',
    finland: 'fi',
    iceland: 'is',
    croatia: 'hr',
    romania: 'ro',
    bulgaria: 'bg',
    serbia: 'rs',
    ukraine: 'ua',
    russia: 'ru',
    morocco: 'ma',
    egypt: 'eg',
    'south africa': 'za',
    kenya: 'ke',
    nigeria: 'ng',
    israel: 'il',
    maldives: 'mv',
    'sri lanka': 'lk',
};

/**
 * Common city destinations with their resolved city page slug + country code.
 * Keeps the most popular markets fast and exact; anything else is derived.
 */
export const KNOWN_CITIES: Record<string, { slug: string; countryCode: string }> = {
    lisbon: { slug: 'lisbon', countryCode: 'pt' },
    lisboa: { slug: 'lisbon', countryCode: 'pt' },
    porto: { slug: 'porto', countryCode: 'pt' },
    paris: { slug: 'paris', countryCode: 'fr' },
    nice: { slug: 'nice', countryCode: 'fr' },
    london: { slug: 'london', countryCode: 'gb' },
    manchester: { slug: 'manchester', countryCode: 'gb' },
    edinburgh: { slug: 'edinburgh', countryCode: 'gb' },
    barcelona: { slug: 'barcelona', countryCode: 'es' },
    madrid: { slug: 'madrid', countryCode: 'es' },
    seville: { slug: 'seville', countryCode: 'es' },
    amsterdam: { slug: 'amsterdam', countryCode: 'nl' },
    rotterdam: { slug: 'rotterdam', countryCode: 'nl' },
    rome: { slug: 'rome', countryCode: 'it' },
    milan: { slug: 'milan', countryCode: 'it' },
    florence: { slug: 'florence', countryCode: 'it' },
    venice: { slug: 'venice', countryCode: 'it' },
    berlin: { slug: 'berlin', countryCode: 'de' },
    munich: { slug: 'munich', countryCode: 'de' },
    frankfurt: { slug: 'frankfurt', countryCode: 'de' },
    tokyo: { slug: 'tokyo', countryCode: 'jp' },
    osaka: { slug: 'osaka', countryCode: 'jp' },
    kyoto: { slug: 'kyoto', countryCode: 'jp' },
    dublin: { slug: 'dublin', countryCode: 'ie' },
    prague: { slug: 'prague', countryCode: 'cz' },
    vienna: { slug: 'vienna', countryCode: 'at' },
    'buenos aires': { slug: 'buenos-aires', countryCode: 'ar' },
    dubai: { slug: 'dubai', countryCode: 'ae' },
    'abu dhabi': { slug: 'abu-dhabi', countryCode: 'ae' },
    bangkok: { slug: 'bangkok', countryCode: 'th' },
    singapore: { slug: 'singapore', countryCode: 'sg' },
    'new york': { slug: 'new-york', countryCode: 'us' },
    miami: { slug: 'miami', countryCode: 'us' },
    'san francisco': { slug: 'san-francisco', countryCode: 'us' },
    chicago: { slug: 'chicago', countryCode: 'us' },
    'los angeles': { slug: 'los-angeles', countryCode: 'us' },
    'las vegas': { slug: 'las-vegas', countryCode: 'us' },
    boston: { slug: 'boston', countryCode: 'us' },
    washington: { slug: 'washington', countryCode: 'us' },
    seattle: { slug: 'seattle', countryCode: 'us' },
    orlando: { slug: 'orlando', countryCode: 'us' },
    austin: { slug: 'austin', countryCode: 'us' },
    nashville: { slug: 'nashville', countryCode: 'us' },
    toronto: { slug: 'toronto', countryCode: 'ca' },
    vancouver: { slug: 'vancouver', countryCode: 'ca' },
    montreal: { slug: 'montreal', countryCode: 'ca' },
    sydney: { slug: 'sydney', countryCode: 'au' },
    melbourne: { slug: 'melbourne', countryCode: 'au' },
    istanbul: { slug: 'istanbul', countryCode: 'tr' },
    athens: { slug: 'athens', countryCode: 'gr' },
    brussels: { slug: 'brussels', countryCode: 'be' },
    copenhagen: { slug: 'copenhagen', countryCode: 'dk' },
    stockholm: { slug: 'stockholm', countryCode: 'se' },
    oslo: { slug: 'oslo', countryCode: 'no' },
    warsaw: { slug: 'warsaw', countryCode: 'pl' },
    budapest: { slug: 'budapest', countryCode: 'hu' },
    marrakech: { slug: 'marrakech', countryCode: 'ma' },
    'cape town': { slug: 'cape-town', countryCode: 'za' },
    mumbai: { slug: 'mumbai', countryCode: 'in' },
    'new delhi': { slug: 'new-delhi', countryCode: 'in' },
    'hong kong': { slug: 'hong-kong', countryCode: 'hk' },
    seoul: { slug: 'seoul', countryCode: 'kr' },
    'kuala lumpur': { slug: 'kuala-lumpur', countryCode: 'my' },
    jakarta: { slug: 'jakarta', countryCode: 'id' },
    manila: { slug: 'manila', countryCode: 'ph' },
    taipei: { slug: 'taipei', countryCode: 'tw' },
};
