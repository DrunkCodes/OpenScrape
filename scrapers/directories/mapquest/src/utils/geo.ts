/**
 * Geographic helpers for radius ("within X metres of a point") targeting.
 *
 * There is deliberately no geocoding here: we never guess coordinates for a
 * place name. A radius always comes from coordinates supplied in the input, so
 * the circle is exact and the behaviour is predictable.
 */

export interface Coordinates {
    latitude: number;
    longitude: number;
}

/** Great-circle distance in whole metres between two coordinates. */
export function distanceMeters(from: Coordinates, to: Coordinates): number {
    const EARTH_RADIUS_M = 6_371_000;
    const toRad = (degrees: number): number => (degrees * Math.PI) / 180;

    const dLat = toRad(to.latitude - from.latitude);
    const dLon = toRad(to.longitude - from.longitude);
    const lat1 = toRad(from.latitude);
    const lat2 = toRad(to.latitude);

    const h =
        Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;

    return Math.round(2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h))));
}

/** True when both coordinates are present. */
export function hasCoordinates(point: { latitude: number | null; longitude: number | null }): boolean {
    return (
        typeof point.latitude === 'number' &&
        Number.isFinite(point.latitude) &&
        typeof point.longitude === 'number' &&
        Number.isFinite(point.longitude)
    );
}
