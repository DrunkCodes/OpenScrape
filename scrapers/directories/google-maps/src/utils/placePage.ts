import type { PlaceRecord } from '../types.js';

/** Canonical Google Maps place URL used for page + authenticated preview fetches. */
export function buildPlacePageUrl(place: Pick<PlaceRecord, 'title' | 'dataId' | 'latitude' | 'longitude'>): string | null {
    if (!place.dataId || place.latitude == null || place.longitude == null) return null;
    const title = place.title?.trim() || 'place';
    return `https://www.google.com/maps/place/${encodeURIComponent(title)}/@${place.latitude},${place.longitude},17z/data=!4m2!3m1!1s${encodeURIComponent(place.dataId)}`;
}

export function extractKgIdFromBusiness(business: unknown[]): string | null {
    const value = business[89];
    if (typeof value === 'string' && value.startsWith('/g/')) return value;
    return null;
}

/** Preview path from place HTML preload link (`/maps/preview/place?...`). */
export function extractPreviewPathFromHtml(html: string): string | null {
    const match = html.match(/href="(\/maps\/preview\/place[^"]+)"/);
    if (!match) return null;
    return match[1].replace(/&amp;/g, '&');
}

export function extractSessionIdFromHtml(html: string): string | null {
    const match = html.match(/kEI='([^']+)'/);
    return match?.[1] ?? null;
}