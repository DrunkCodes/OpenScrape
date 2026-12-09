import { buildMapquestPlaceUrl } from '../features/search.js';
import type { ResolvedPlace } from '../features/scrapeByUrl.js';
import { categoriesOf } from '../parsers/entity.js';
import type { NormalizedSearchTask, PlaceRecord } from '../types.js';
import type { RawMqNode } from '../utils/mapquestClient.js';

function toNumber(value: unknown): number | null {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string') {
        const parsed = Number.parseInt(value, 10);
        return Number.isFinite(parsed) ? parsed : null;
    }
    return null;
}

function formatAddress(node: RawMqNode): string {
    const location = node.location ?? {};
    const parts = [
        location.street,
        location.secondary,
        location.locality,
        [location.region, location.postcode].filter(Boolean).join(' '),
    ]
        .map((part) => String(part ?? '').trim())
        .filter(Boolean);
    return parts.join(', ');
}

/**
 * Convert a raw search result into a canonical, flat dataset row.
 * Returns null when the result carries no usable identity.
 */
export function toPlaceRecord(
    task: NormalizedSearchTask,
    node: RawMqNode,
    position: number | null = null,
): PlaceRecord | null {
    if (!node?.id) return null;

    const placeId = String(node.id);
    const title = String(node.name ?? '').trim();
    if (!title) return null;

    const { category } = categoriesOf(node);
    const latitude = typeof node.coordinates?.latitude === 'number' ? node.coordinates.latitude : null;
    const longitude = typeof node.coordinates?.longitude === 'number' ? node.coordinates.longitude : null;

    const record: PlaceRecord = {
        featureType: task.featureType,
        scrapedAt: new Date().toISOString(),

        title,
        category,
        address: formatAddress(node),
        phone: node.phone ? String(node.phone).trim() : null,
        website: null,

        rating: typeof node.rating?.value === 'number' ? node.rating.value : null,
        reviewCount: toNumber(node.reviews?.totalCount),
        ratingSource: node.rating?.provider ? String(node.rating.provider).trim() : null,

        openStatus: null,
        permanentlyClosed: false,

        latitude,
        longitude,
        imageUrl: node.photoUrl ?? null,

        placeId,
        mqId: placeId,
        mapquestUrl: node.url ?? buildMapquestPlaceUrl(title, placeId),

        addressLine: null,
        city: null,
        state: null,
        postalCode: null,
        country: null,
        openingHours: null,

        description: node.description ? String(node.description).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim() : null,
        priceLevel: node.price ? String(node.price) : null,
        categories: Array.isArray(node.categories) ? node.categories : [],

        emails: [],
        socials: [],

        searchQuery: task.query,
        searchLocation: task.location,
        searchTaskIndex: task.taskIndex,
        searchTaskLabel: task.label,
        position,
        distanceMeters: null,
        detailsFetched: false,
        sourceUrl: null,
        linkMatch: null,
    };

    return record;
}

/** Build a canonical row from a directly supplied business link. */
export function toPlaceRecordFromUrl(resolved: ResolvedPlace, urlIndex: number): PlaceRecord | null {
    const node = resolved.node;
    const title = String(node?.name ?? resolved.title ?? '').trim();
    if (!title) return null;

    const placeId = node?.id ?? (resolved.mqId ? `mq:${resolved.mqId}` : resolved.sourceUrl);
    const { category } = categoriesOf(node ?? { id: placeId, name: title });

    const record: PlaceRecord = {
        featureType: 'scrape_by_url',
        scrapedAt: new Date().toISOString(),

        title,
        category,
        address: node ? formatAddress(node) : '',
        phone: node?.phone ? String(node.phone).trim() : null,
        website: null,

        rating: typeof node?.rating?.value === 'number' ? node.rating.value : null,
        reviewCount: toNumber(node?.reviews?.totalCount),
        ratingSource: node?.rating?.provider ? String(node.rating.provider).trim() : null,

        openStatus: null,
        permanentlyClosed: false,

        latitude: typeof node?.coordinates?.latitude === 'number' ? node.coordinates.latitude : null,
        longitude: typeof node?.coordinates?.longitude === 'number' ? node.coordinates.longitude : null,
        imageUrl: node?.photoUrl ?? null,

        placeId,
        mqId: node?.id ?? resolved.mqId ?? placeId,
        mapquestUrl: resolved.sourceUrl,

        addressLine: null,
        city: null,
        state: null,
        postalCode: null,
        country: null,
        openingHours: null,

        description: node?.description
            ? String(node.description).replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
            : null,
        priceLevel: node?.price ? String(node.price) : null,
        categories: Array.isArray(node?.categories) ? (node?.categories as string[]) : [],

        emails: [],
        socials: [],

        searchQuery: resolved.title,
        searchLocation: '',
        searchTaskIndex: urlIndex,
        searchTaskLabel: resolved.sourceUrl,
        position: null,
        distanceMeters: null,
        detailsFetched: false,
        sourceUrl: resolved.sourceUrl,
        linkMatch: resolved.linkMatch,
    };

    return record;
}
