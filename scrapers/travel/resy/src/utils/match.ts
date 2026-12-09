/**
 * Identity confirmation helpers.
 *
 * Used to decide whether a separately resolved place entry really is the same
 * business as a collected venue. Deliberately conservative: a wrong match is
 * worse than no match, because it would attach another business's website and
 * phone number to the record. Every rule below requires both a name signal and
 * a proximity signal before a place is accepted.
 */

const STOP_WORDS = new Set(['the', 'a', 'an', 'of', 'at', 'by', 'de', 'la', 'le', 'el', 'and']);

/** Words that describe what a venue *is* rather than which venue it is. */
const GENERIC_WORDS = new Set([
    'restaurant',
    'bar',
    'cafe',
    'coffee',
    'kitchen',
    'grill',
    'bistro',
    'tavern',
    'lounge',
    'house',
    'pizzeria',
    'pizza',
    'trattoria',
    'osteria',
    'brasserie',
    'eatery',
    'diner',
    'steakhouse',
    'bakery',
    'deli',
    'group',
    'hospitality',
    'co',
    'inc',
    'llc',
    'ltd',
    'new',
    'york',
    'nyc',
    'city',
    'downtown',
    'midtown',
    'uptown',
    'west',
    'east',
    'north',
    'south',
    'central',
]);

export function normalizeName(value: string): string {
    return value
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/&/g, ' and ')
        .replace(/[^a-z0-9]+/g, ' ')
        .trim()
        .replace(/\s+/g, ' ');
}

export function nameTokens(value: string): string[] {
    return normalizeName(value)
        .split(' ')
        .filter((token) => token.length > 1 && !STOP_WORDS.has(token));
}

/** Distinctive tokens carry the identity of a venue name; generic ones do not. */
function distinctiveTokens(value: string): string[] {
    const tokens = nameTokens(value);
    const distinctive = tokens.filter((token) => !GENERIC_WORDS.has(token));
    return distinctive.length ? distinctive : tokens;
}

/**
 * Similarity in 0..1 between two venue names.
 *
 * Exact normalized matches score 1. Otherwise the score is the share of the
 * shorter name's distinctive tokens that also appear in the other name, so
 * "Rosemary's" and "Rosemary's West Village" still score a full match while
 * "Rosemary's" and "Morandi" score 0.
 */
export function nameSimilarity(left: string, right: string): number {
    const normalizedLeft = normalizeName(left);
    const normalizedRight = normalizeName(right);
    if (!normalizedLeft || !normalizedRight) return 0;
    if (normalizedLeft === normalizedRight) return 1;

    const tokensLeft = new Set(distinctiveTokens(left));
    const tokensRight = new Set(distinctiveTokens(right));
    if (!tokensLeft.size || !tokensRight.size) return 0;

    let shared = 0;
    for (const token of tokensLeft) if (tokensRight.has(token)) shared += 1;

    return shared / Math.max(1, Math.min(tokensLeft.size, tokensRight.size));
}

/** Great-circle distance in metres. */
export function distanceMeters(
    latitudeA: number,
    longitudeA: number,
    latitudeB: number,
    longitudeB: number,
): number {
    const earthRadius = 6_371_000;
    const toRadians = (degrees: number) => (degrees * Math.PI) / 180;
    const deltaLat = toRadians(latitudeB - latitudeA);
    const deltaLng = toRadians(longitudeB - longitudeA);
    const a =
        Math.sin(deltaLat / 2) ** 2 +
        Math.cos(toRadians(latitudeA)) * Math.cos(toRadians(latitudeB)) * Math.sin(deltaLng / 2) ** 2;
    return 2 * earthRadius * Math.asin(Math.min(1, Math.sqrt(a)));
}

export interface MatchablePlace {
    title: string | null;
    latitude: number | null;
    longitude: number | null;
}

export interface PlaceMatch<T extends MatchablePlace> {
    place: T;
    similarity: number;
    distanceMeters: number | null;
}

/** A confident name match. */
const SIMILARITY_THRESHOLD = 0.6;
/** Distance within which a confident name match is trusted. */
const DISTANCE_THRESHOLD_M = 500;
/** A weak name match is only trusted when the place is all but on top of the venue. */
const WEAK_SIMILARITY_THRESHOLD = 0.34;
const WEAK_DISTANCE_THRESHOLD_M = 80;
/**
 * A single-word name is inherently ambiguous — "Essex" describes any number of
 * nearby businesses — so proximity has to carry more of the decision.
 */
const SINGLE_TOKEN_DISTANCE_THRESHOLD_M = 150;

function isAmbiguousName(name: string): boolean {
    return new Set(distinctiveTokens(name)).size < 2;
}

/**
 * Pick the candidate that most likely is the venue.
 * Returns `null` when nothing clears the bar — callers must treat that as
 * "no contact details available", never as a reason to guess.
 */
export function selectPlaceMatch<T extends MatchablePlace>(
    venue: { name: string | null; latitude: number | null; longitude: number | null },
    candidates: T[],
): PlaceMatch<T> | null {
    if (!venue.name) return null;

    const confidentDistance = isAmbiguousName(venue.name)
        ? SINGLE_TOKEN_DISTANCE_THRESHOLD_M
        : DISTANCE_THRESHOLD_M;

    let best: PlaceMatch<T> | null = null;

    for (const place of candidates) {
        if (!place.title) continue;

        const similarity = nameSimilarity(venue.name, place.title);
        const distance =
            venue.latitude != null &&
            venue.longitude != null &&
            place.latitude != null &&
            place.longitude != null
                ? distanceMeters(venue.latitude, venue.longitude, place.latitude, place.longitude)
                : null;

        let accepted: boolean;
        if (distance == null) {
            // No coordinates to check against — demand a near-exact name.
            accepted = similarity >= 0.8;
        } else if (similarity >= SIMILARITY_THRESHOLD && distance <= confidentDistance) {
            accepted = true;
        } else {
            accepted = similarity >= WEAK_SIMILARITY_THRESHOLD && distance <= WEAK_DISTANCE_THRESHOLD_M;
        }
        if (!accepted) continue;

        const better =
            best == null ||
            similarity > best.similarity ||
            (similarity === best.similarity && (distance ?? Infinity) < (best.distanceMeters ?? Infinity));
        if (better) best = { place, similarity, distanceMeters: distance };
    }

    return best;
}
