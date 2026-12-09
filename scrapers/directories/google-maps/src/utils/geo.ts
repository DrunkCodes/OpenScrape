import type { NormalizedSearchTask } from '../types.js';

export interface Coordinates {
    lat: number;
    lng: number;
    label: string;
}

const LOCATION_COORDS: Record<string, Coordinates> = {
    'new york, ny': { lat: 40.758, lng: -73.9855, label: 'New York, NY' },
    'new york': { lat: 40.758, lng: -73.9855, label: 'New York, NY' },
    manhattan: { lat: 40.758, lng: -73.9855, label: 'Manhattan' },
    brooklyn: { lat: 40.6782, lng: -73.9442, label: 'Brooklyn' },
    'los angeles, ca': { lat: 34.0522, lng: -118.2437, label: 'Los Angeles, CA' },
    'los angeles': { lat: 34.0522, lng: -118.2437, label: 'Los Angeles, CA' },
    chicago: { lat: 41.8781, lng: -87.6298, label: 'Chicago, IL' },
    'san francisco, ca': { lat: 37.7749, lng: -122.4194, label: 'San Francisco, CA' },
    'san francisco': { lat: 37.7749, lng: -122.4194, label: 'San Francisco, CA' },
    austin: { lat: 30.2672, lng: -97.7431, label: 'Austin, TX' },
    'austin, tx': { lat: 30.2672, lng: -97.7431, label: 'Austin, TX' },
    miami: { lat: 25.7617, lng: -80.1918, label: 'Miami, FL' },
    london: { lat: 51.5074, lng: -0.1278, label: 'London, UK' },
    'united states': { lat: 39.8283, lng: -98.5795, label: 'United States' },
    'united kingdom': { lat: 55.3781, lng: -3.436, label: 'United Kingdom' },
};

export function resolveLocationCoordinates(location: string, coords?: { latitude: number | null; longitude: number | null }): Coordinates {
    if (coords?.latitude != null && coords?.longitude != null) {
        return {
            lat: coords.latitude,
            lng: coords.longitude,
            label: location || `${coords.latitude},${coords.longitude}`,
        };
    }

    const key = location.trim().toLowerCase();
    if (LOCATION_COORDS[key]) return LOCATION_COORDS[key];

    for (const [name, entry] of Object.entries(LOCATION_COORDS)) {
        if (key.includes(name)) return entry;
    }

    return LOCATION_COORDS['united states'];
}

export function resolveTaskCoordinates(task: NormalizedSearchTask): Coordinates {
    return resolveLocationCoordinates(task.location, {
        latitude: task.latitude,
        longitude: task.longitude,
    });
}

export function zoomForRadius(radiusMeters: number): number {
    if (radiusMeters <= 500) return 16;
    if (radiusMeters <= 1500) return 15;
    if (radiusMeters <= 5000) return 14;
    if (radiusMeters <= 15000) return 13;
    if (radiusMeters <= 50000) return 11;
    return 9;
}

