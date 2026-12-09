/**
 * Coordinate and distance calculations.
 */

export interface Coordinates {
    latitude: number;
    longitude: number;
}

export function distanceMeters(a: Coordinates, b: Coordinates): number {
    const R = 6371e3; // Earth radius in metres
    const φ1 = (a.latitude * Math.PI) / 180;
    const φ2 = (b.latitude * Math.PI) / 180;
    const Δφ = ((b.latitude - a.latitude) * Math.PI) / 180;
    const Δλ = ((b.longitude - a.longitude) * Math.PI) / 180;

    const x =
        Math.sin(Δφ / 2) * Math.sin(Δφ / 2) +
        Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ / 2) * Math.sin(Δλ / 2);
    const c = 2 * Math.atan2(Math.sqrt(x), Math.sqrt(1 - x));

    return Math.round(R * c);
}

export function hasCoordinates(record: { latitude?: number | null; longitude?: number | null }): record is { latitude: number; longitude: number } {
    return (
        typeof record.latitude === 'number' &&
        !Number.isNaN(record.latitude) &&
        typeof record.longitude === 'number' &&
        !Number.isNaN(record.longitude)
    );
}
