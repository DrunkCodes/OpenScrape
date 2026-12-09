import { buildBingPlaceUrl } from '../features/search.js';
import type { ResolvedPlace } from '../features/scrapeByUrl.js';
import { extractOpeningHours, extractStructuredAddress } from '../parsers/entity.js';
import type { NormalizedSearchTask, PlaceRecord } from '../types.js';

/** True when the listing is flagged permanently or temporarily closed. */
export function isClosed(entity: Record<string, unknown>): boolean {
    const status = String(entity?.openStatus ?? '')
        .trim()
        .toLowerCase();
    if (
        status.includes('permanently closed') ||
        status.includes('temporarily closed') ||
        status.includes('closed down')
    ) {
        return true;
    }

    const hoursText = String(entity?.openHoursText ?? '')
        .trim()
        .toLowerCase();
    return (
        !status &&
        (hoursText.includes('permanently closed') || hoursText.includes('temporarily closed'))
    );
}

function toNumber(value: unknown): number | null {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string') {
        const parsed = Number.parseInt(value, 10);
        return Number.isFinite(parsed) ? parsed : null;
    }
    return null;
}

/**
 * Convert a raw search result into a canonical, flat dataset row.
 * Returns null when the result carries no usable identity.
 */
export function toPlaceRecord(
    task: NormalizedSearchTask,
    raw: Record<string, unknown>,
    position: number | null = null,
): PlaceRecord | null {
    const entity = raw?.entity as Record<string, unknown> | undefined;
    if (!entity || !entity.id) return null;

    const placeId = String(entity.id);
    const ypid = placeId.startsWith('ypid:') ? placeId.slice(5) : placeId;
    const title = String(entity.title ?? '').trim();
    const address = String(entity.address ?? '').trim();
    const geometry = (raw?.geometry ?? {}) as Record<string, unknown>;

    const record: PlaceRecord = {
        featureType: task.featureType,
        scrapedAt: new Date().toISOString(),

        title,
        category: String(entity.primaryCategoryName ?? entity.primaryStyleCategory ?? '').trim(),
        address,
        phone: entity.phone ? String(entity.phone).trim() : null,
        website: entity.website ? String(entity.website).trim() : null,

        rating: typeof entity.ratingValue === 'number' ? entity.ratingValue : null,
        reviewCount: toNumber(entity.ratingCount),
        ratingSource: entity.ratingSourceName ? String(entity.ratingSourceName).trim() : null,

        openStatus: entity.openStatus ? String(entity.openStatus).trim() : null,
        permanentlyClosed: isClosed(entity),

        latitude: typeof geometry.y === 'number' ? geometry.y : null,
        longitude: typeof geometry.x === 'number' ? geometry.x : null,
        imageUrl: entity.imageUrl ? String(entity.imageUrl) : null,

        placeId,
        ypid,
        bingUrl: buildBingPlaceUrl(title || address, ypid),

        addressLine: null,
        city: null,
        state: null,
        postalCode: null,
        country: null,
        openingHours: null,

        emails: [],
        socials: [],

        searchQuery: task.query,
        searchLocation: task.location,
        searchTaskIndex: task.taskIndex,
        searchTaskLabel: task.label,
        position,
        distanceMeters: null,
        sourceUrl: null,
        linkMatch: null,
    };

    return record;
}

/**
 * Build a canonical row from a directly supplied Bing Maps business link.
 * Uses the resolved listing when one was found and degrades to the link's own
 * details (name + structured address/hours) when it was not.
 */
export function toPlaceRecordFromUrl(
    resolved: ResolvedPlace,
    urlIndex: number,
): PlaceRecord | null {
    const entity = (resolved.entity?.entity ?? {}) as Record<string, unknown>;
    const geometry = (resolved.entity?.geometry ?? {}) as Record<string, unknown>;

    const title = String(entity.title ?? resolved.title ?? '').trim();
    const listingId = entity.id ? String(entity.id) : '';
    const placeId = listingId || (resolved.ypid ? `ypid:${resolved.ypid}` : resolved.sourceUrl);
    if (!title && !listingId) return null;

    const ypid = resolved.ypid ?? (listingId.startsWith('ypid:') ? listingId.slice(5) : listingId);

    const record: PlaceRecord = {
        featureType: 'scrape_by_url',
        scrapedAt: new Date().toISOString(),

        title,
        category: String(entity.primaryCategoryName ?? entity.primaryStyleCategory ?? '').trim(),
        address: String(entity.address ?? '').trim(),
        phone: entity.phone ? String(entity.phone).trim() : null,
        website: entity.website ? String(entity.website).trim() : null,

        rating: typeof entity.ratingValue === 'number' ? entity.ratingValue : null,
        reviewCount: toNumber(entity.ratingCount),
        ratingSource: entity.ratingSourceName ? String(entity.ratingSourceName).trim() : null,

        openStatus: entity.openStatus ? String(entity.openStatus).trim() : null,
        permanentlyClosed: isClosed(entity),

        latitude: typeof geometry.y === 'number' ? geometry.y : null,
        longitude: typeof geometry.x === 'number' ? geometry.x : null,
        imageUrl: entity.imageUrl ? String(entity.imageUrl) : null,

        placeId,
        ypid,
        bingUrl: resolved.sourceUrl || buildBingPlaceUrl(title || placeId, ypid),

        ...extractStructuredAddress(resolved.facts),
        openingHours: extractOpeningHours(resolved.facts),

        emails: [],
        socials: [],

        searchQuery: resolved.title,
        searchLocation: '',
        searchTaskIndex: urlIndex,
        searchTaskLabel: resolved.sourceUrl,
        position: null,
        distanceMeters: null,
        sourceUrl: resolved.sourceUrl,
        linkMatch: resolved.linkMatch,
    };

    return record;
}
