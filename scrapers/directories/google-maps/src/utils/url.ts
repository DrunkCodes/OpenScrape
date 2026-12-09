import type { ParsedMapsUrl } from '../types.js';

const MAPS_HOST_PATTERN = /(^|\.)google\.com$|^maps\.app\.goo\.gl$/i;

export function isGoogleMapsUrl(value: string): boolean {
    const trimmed = value.trim();
    if (!trimmed) return false;

    if (trimmed.startsWith('maps.app.goo.gl/')) return true;

    try {
        const url = new URL(trimmed.startsWith('http') ? trimmed : `https://${trimmed}`);
        if (url.hostname === 'maps.app.goo.gl') return true;
        return MAPS_HOST_PATTERN.test(url.hostname) && (url.pathname.includes('/maps') || url.search.includes('maps'));
    } catch {
        return false;
    }
}

function decodePlaceTitle(segment: string): string {
    return decodeURIComponent(segment.replace(/\+/g, ' ')).trim();
}

function parseAtCoordinates(value: string): { latitude: number | null; longitude: number | null; zoom: number | null } {
    const match = value.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?),(\d+(?:\.\d+)?)z/i);
    if (!match) {
        return { latitude: null, longitude: null, zoom: null };
    }
    return {
        latitude: Number.parseFloat(match[1]),
        longitude: Number.parseFloat(match[2]),
        zoom: Number.parseFloat(match[3]),
    };
}

export function parseMapsUrl(url: string): ParsedMapsUrl {
    const originalUrl = url.trim();
    const parsed = new URL(originalUrl.startsWith('http') ? originalUrl : `https://${originalUrl}`);
    const full = `${parsed.pathname}${parsed.search}${parsed.hash}`;

    const result: ParsedMapsUrl = {
        title: null,
        dataId: null,
        placeId: null,
        latitude: null,
        longitude: null,
        zoom: null,
        kgId: null,
        cid: null,
        originalUrl,
        resolvedUrl: parsed.toString(),
    };

    const placeMatch = parsed.pathname.match(/\/maps\/place\/([^/]+)/i);
    if (placeMatch) {
        result.title = decodePlaceTitle(placeMatch[1]);
    }

    const atCoords = parseAtCoordinates(full);
    result.latitude = atCoords.latitude;
    result.longitude = atCoords.longitude;
    result.zoom = atCoords.zoom;

    const dataIdMatch = full.match(/!1s(0x[a-f0-9]+:0x[a-f0-9]+)/i) ?? full.match(/\/data=.*!1s(0x[a-f0-9]+:0x[a-f0-9]+)/i);
    if (dataIdMatch) result.dataId = dataIdMatch[1];

    const latMatch = full.match(/!3d(-?\d+(?:\.\d+)?)/i);
    const lngMatch = full.match(/!4d(-?\d+(?:\.\d+)?)/i);
    if (latMatch) result.latitude = Number.parseFloat(latMatch[1]);
    if (lngMatch) result.longitude = Number.parseFloat(lngMatch[1]);

    const kgMatch = full.match(/!15m2!1m1!4s([^!]+)/i) ?? full.match(/\/g\/([^/?#]+)/i);
    if (kgMatch) {
        result.kgId = kgMatch[1].startsWith('/g/') ? kgMatch[1] : `/g/${kgMatch[1]}`;
    }

    const placeIdParam = parsed.searchParams.get('query_place_id') ?? parsed.searchParams.get('place_id');
    if (placeIdParam) result.placeId = placeIdParam;

    const cidParam = parsed.searchParams.get('cid');
    if (cidParam) result.cid = cidParam;

    const qParam = parsed.searchParams.get('q');
    if (qParam?.startsWith('place_id:')) {
        result.placeId = qParam.slice('place_id:'.length);
    } else if (!result.title && qParam) {
        result.title = qParam;
    }

    return result;
}

export function buildPlaceUrl(input: {
    title?: string | null;
    placeId?: string | null;
    dataId?: string | null;
    latitude?: number | null;
    longitude?: number | null;
}): string {
    const title = input.title?.trim() || 'place';
    const lat = input.latitude;
    const lng = input.longitude;
    if (lat != null && lng != null && input.dataId) {
        return `https://www.google.com/maps/place/${encodeURIComponent(title)}/@${lat},${lng},17z/data=!4m2!3m1!1s${encodeURIComponent(input.dataId)}`;
    }

    if (input.placeId) {
        return `https://www.google.com/maps/search/?api=1&query_place_id=${encodeURIComponent(input.placeId)}`;
    }

    return `https://www.google.com/maps/search/${encodeURIComponent(title)}`;
}

export function encodePlusCode(_latitude: number, _longitude: number): string | null {
    return null;
}