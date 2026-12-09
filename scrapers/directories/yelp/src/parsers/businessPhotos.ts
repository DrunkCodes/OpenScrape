import type { BusinessPhotoRecord, PhotosCategory, PhotosSortBy, ReviewAuthor } from '../types.js';
import { GRAPHQL_OPERATION_NAMES } from '../config/graphqlOperations.js';
import { parseGraphQLResponse } from '../utils/graphqlClient.js';
import { decodeHtmlEntities } from '../utils/parsing.js';

export interface ParsedPhotoData {
    photoId: string | null;
    encBizId: string | null;
    bizId: string | null;
    businessName: string | null;
    url: string;
    thumbnailUrl: string | null;
    caption: string | null;
    uploadDate: string | null;
    author: ReviewAuthor | null;
    category: string | null;
    likeCount: number | null;
    position: number;
}

export interface PhotoGalleryPageInfo {
    hasNextPage: boolean;
    endCursor: string | null;
    totalCount: number | null;
}

export interface PhotoGalleryParseResult {
    photos: ParsedPhotoData[];
    pageInfo: PhotoGalleryPageInfo;
}

const PHOTOS_PER_HTML_PAGE = 30;

function asRecord(value: unknown): Record<string, unknown> | null {
    return value && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null;
}

function asArray<T = unknown>(value: unknown): T[] {
    return Array.isArray(value) ? (value as T[]) : [];
}

function pickString(...values: unknown[]): string | null {
    for (const value of values) {
        if (typeof value === 'string' && value.trim()) return value.trim();
        if (typeof value === 'number' && Number.isFinite(value)) return String(value);
    }
    return null;
}

function pickNumber(...values: unknown[]): number | null {
    for (const value of values) {
        if (typeof value === 'number' && Number.isFinite(value)) return value;
        if (typeof value === 'string' && value.trim()) {
            const parsed = parseFloat(value.replace(/,/g, ''));
            if (Number.isFinite(parsed)) return parsed;
        }
    }
    return null;
}

/** Map Actor photosCategory to Yelp biz_photos tab alias. */
export function photosCategoryToTab(category: PhotosCategory | undefined): string | null {
    switch (category) {
        case 'food':
            return 'food';
        case 'menu':
            return 'menu';
        case 'inside':
            return 'interior';
        case 'outside':
            return 'outside';
        case 'all':
            return 'all';
        default:
            return null;
    }
}

function parsePhotoUrl(node: Record<string, unknown>): { url: string | null; thumbnailUrl: string | null } {
    const photoUrl = asRecord(node.photoUrl);
    if (!photoUrl) {
        const direct = pickString(node.photoUrl, node.url);
        return {
            url: direct?.startsWith('http') ? direct : null,
            thumbnailUrl: direct?.startsWith('http') ? direct : null,
        };
    }

    const entries = Object.entries(photoUrl);
    let url: string | null = null;
    let thumbnailUrl: string | null = null;

    for (const [key, value] of entries) {
        if (typeof value !== 'string' || !value.startsWith('http')) continue;
        if (!thumbnailUrl && (key.includes('SQUARE') || key.includes('SMALL') || key.includes('MEDIUM'))) {
            thumbnailUrl = value;
        }
        if (key.includes('ORIGINAL') || key.includes('LARGE')) {
            url = value;
        }
    }

    if (!url) {
        url = pickString(
            ...entries
                .filter(([, value]) => typeof value === 'string' && value.startsWith('http'))
                .map(([, value]) => value),
        );
    }

    if (!thumbnailUrl) thumbnailUrl = url;

    return { url, thumbnailUrl };
}

function parseAuthor(raw: unknown, includeUserInfo: boolean): ReviewAuthor | null {
    if (!includeUserInfo) return null;

    const author = asRecord(raw);
    if (!author) return null;

    const encid = pickString(author.encid, author.userId);
    const profilePhoto = asRecord(author.profilePhoto);
    const photoUrl = pickString(
        author.profilePhotoUrl,
        profilePhoto?.photoUrl,
        profilePhoto?.url,
        author.photoUrl,
    );

    return {
        name: pickString(author.displayName, author.name),
        profileUrl: encid ? `https://www.yelp.com/user_details?userid=${encid}` : null,
        reviewCount: pickNumber(author.reviewCount),
        photoUrl: typeof photoUrl === 'string' && photoUrl.startsWith('http') ? photoUrl : null,
        location: pickString(author.displayLocation, author.location),
    };
}

function parseLikeCount(node: Record<string, unknown>): number | null {
    const container = asRecord(node.availableReactionsContainer);
    for (const item of asArray(container?.availableReactions)) {
        const reaction = asRecord(item);
        if (reaction?.reactionType === 'PHOTO_LIKE') {
            return pickNumber(reaction.count);
        }
    }
    return pickNumber(node.helpfulCount, node.likeCount);
}

function parsePhotoNode(
    node: Record<string, unknown>,
    position: number,
    businessFallback?: {
        encBizId: string | null;
        alias: string | null;
        name: string | null;
    },
    options: { includeUserInfo?: boolean; category?: string | null } = {},
): ParsedPhotoData | null {
    if (node.__typename && node.__typename !== 'BusinessPhoto') return null;

    const photoId = pickString(node.encid, node.photoId, node.id);
    const { url, thumbnailUrl } = parsePhotoUrl(node);
    if (!photoId && !url) return null;

    const createdAt = asRecord(node.createdAt);
    const uploadDate = pickString(createdAt?.utcDateTime, createdAt?.localDateTime, node.uploadDate);

    const business = asRecord(node.business);
    const encBizId = pickString(business?.encid, businessFallback?.encBizId);
    const bizId = pickString(business?.alias, businessFallback?.alias);
    const businessName = pickString(business?.name, businessFallback?.name);

    const resolvedUrl =
        url ??
        (photoId ? `https://s3-media0.fl.yelpcdn.com/bphoto/${photoId}/o.jpg` : '');

    return {
        photoId,
        encBizId,
        bizId,
        businessName,
        url: resolvedUrl,
        thumbnailUrl,
        caption: pickString(node.caption, node.description),
        uploadDate,
        author: parseAuthor(node.uploadingUser ?? node.author, options.includeUserInfo === true),
        category: options.category ?? pickString(node.category, node.tabAlias),
        likeCount: parseLikeCount(node),
        position,
    };
}

function extractBusinessRoot(payload: unknown): Record<string, unknown> | null {
    const parsed = parseGraphQLResponse(payload, GRAPHQL_OPERATION_NAMES.GetBizPhotosMediaGrid);
    const business = asRecord(parsed.data)?.businessByEncidOrAlias;
    if (business) return business as Record<string, unknown>;

    const items = Array.isArray(payload) ? payload : [payload];
    for (const item of items) {
        const record = asRecord(item);
        const fromData = asRecord(record?.data)?.businessByEncidOrAlias;
        if (fromData) return fromData as Record<string, unknown>;
    }

    return null;
}

function collectPhotoEdges(business: Record<string, unknown>): Array<{ node: Record<string, unknown>; cursor: string | null }> {
    const edges: Array<{ node: Record<string, unknown>; cursor: string | null }> = [];

    const media = asRecord(business.media);
    const ordered = asRecord(media?.orderedMediaItems);
    for (const edge of asArray(ordered?.edges)) {
        const record = asRecord(edge);
        const node = asRecord(record?.node);
        if (node) {
            edges.push({ node, cursor: pickString(record?.cursor) });
        }
    }

    if (edges.length) return edges;

    const active = asRecord(business.activePhotosConnection);
    for (const edge of asArray(active?.edges)) {
        const record = asRecord(edge);
        const node = asRecord(record?.node);
        if (node) {
            edges.push({ node, cursor: pickString(record?.cursor) });
        }
    }

    return edges;
}

/** Parse GetBizPhotosMediaGrid GraphQL response including pagination metadata. */
export function parseBusinessPhotoGallery(
    payload: unknown,
    options: {
        includeUserInfo?: boolean;
        category?: string | null;
        startPosition?: number;
    } = {},
): PhotoGalleryParseResult {
    const business = extractBusinessRoot(payload);
    if (!business) {
        return {
            photos: [],
            pageInfo: { hasNextPage: false, endCursor: null, totalCount: null },
        };
    }

    const businessFallback = {
        encBizId: pickString(business.encid, business.encBizId),
        alias: pickString(business.alias),
        name: pickString(business.name),
    };

    const edges = collectPhotoEdges(business);
    const photos: ParsedPhotoData[] = [];
    let position = options.startPosition ?? 1;

    for (const edge of edges) {
        const parsed = parsePhotoNode(edge.node, position, businessFallback, options);
        if (parsed) {
            photos.push(parsed);
            position += 1;
        }
    }

    const media = asRecord(business.media);
    const ordered = asRecord(media?.orderedMediaItems);
    const active = asRecord(business.activePhotosConnection);
    const totalCount =
        pickNumber(ordered?.totalCount, active?.totalCount) ??
        pickNumber(business.photoCount);

    const lastEdge = edges[edges.length - 1];
    const endCursor = lastEdge?.cursor ?? null;
    const hasNextPage = Boolean(endCursor) && photos.length > 0;

    return {
        photos,
        pageInfo: {
            hasNextPage,
            endCursor,
            totalCount,
        },
    };
}

function decodeEmbeddedHtml(html: string): string {
    return decodeHtmlEntities(html.replace(/&quot;/g, '"').replace(/&#x2F;/g, '/'));
}

/** Parse photo gallery from biz_photos HTML (embedded Apollo BusinessPhoto nodes). */
export function parseBusinessPhotosHtml(
    html: string,
    options: {
        includeUserInfo?: boolean;
        category?: string | null;
        startPosition?: number;
    } = {},
): PhotoGalleryParseResult {
    const decoded = decodeEmbeddedHtml(html);
    const photos: ParsedPhotoData[] = [];
    const seen = new Set<string>();
    let position = options.startPosition ?? 1;

    const encBizMatch = decoded.match(/"encid"\s*:\s*"([^"]+)"/);
    const aliasMatch = decoded.match(/"alias"\s*:\s*"([^"]+)"/);
    const nameMatch = decoded.match(/"name"\s*:\s*"([^"]{2,120})"/);

    const businessFallback = {
        encBizId: encBizMatch?.[1] ?? null,
        alias: aliasMatch?.[1] ?? null,
        name: nameMatch?.[1] ?? null,
    };

    const pattern =
        /"__typename"\s*:\s*"BusinessPhoto"[\s\S]{0,4000}?"createdAt"\s*:\s*\{[\s\S]{0,400}?\}/g;

    for (const match of decoded.matchAll(pattern)) {
        const chunk = `{${match[0]}}`;
        try {
            const node = JSON.parse(chunk) as Record<string, unknown>;
            const parsed = parsePhotoNode(node, position, businessFallback, options);
            if (!parsed?.photoId || seen.has(parsed.photoId)) continue;
            seen.add(parsed.photoId);
            photos.push(parsed);
            position += 1;
        } catch {
            const encid = match[0].match(/"encid"\s*:\s*"([^"]+)"/)?.[1];
            if (!encid || seen.has(encid)) continue;
            seen.add(encid);
            const caption = match[0].match(/"caption"\s*:\s*"([^"]*)"/)?.[1] ?? null;
            const date =
                match[0].match(/"utcDateTime"\s*:\s*"([^"]+)"/)?.[1] ??
                match[0].match(/"localDateTime"\s*:\s*"([^"]+)"/)?.[1] ??
                null;
            const original =
                match[0].match(/"url\(\{\\"size\\":\\"ORIGINAL\\"\}\)"\s*:\s*"([^"]+)"/)?.[1] ??
                match[0].match(/"url\(\{\\"size\\":\\"ORIGINAL\\"\}\)":\s*"([^"]+)"/)?.[1] ??
                `https://s3-media0.fl.yelpcdn.com/bphoto/${encid}/o.jpg`;

            photos.push({
                photoId: encid,
                encBizId: businessFallback.encBizId,
                bizId: businessFallback.alias,
                businessName: businessFallback.name,
                url: original,
                thumbnailUrl: original.replace('/o.jpg', '/258s.jpg'),
                caption,
                uploadDate: date,
                author: null,
                category: options.category ?? null,
                likeCount: null,
                position,
            });
            position += 1;
        }
    }

    const totalMatch = decoded.match(/"totalCount"\s*:\s*(\d+)/);
    const totalCount = totalMatch ? parseInt(totalMatch[1], 10) : null;
    const hasNextPage =
        photos.length >= PHOTOS_PER_HTML_PAGE &&
        (totalCount == null || position - 1 < totalCount);

    return {
        photos,
        pageInfo: {
            hasNextPage,
            endCursor: null,
            totalCount,
        },
    };
}

/** Parse Yelp photo gallery GraphQL/HTML into photo records. */
export function parseBusinessPhotos(
    payload: unknown,
    options: {
        includeUserInfo?: boolean;
        category?: string | null;
        startPosition?: number;
        isHtml?: boolean;
    } = {},
): ParsedPhotoData[] {
    const result = options.isHtml
        ? parseBusinessPhotosHtml(String(payload), options)
        : parseBusinessPhotoGallery(payload, options);
    return result.photos;
}

export function sortParsedPhotos(photos: ParsedPhotoData[], sortBy: PhotosSortBy = 'newest'): ParsedPhotoData[] {
    const sorted = [...photos];

    if (sortBy === 'oldest') {
        sorted.sort((a, b) => {
            const aTime = a.uploadDate ? Date.parse(a.uploadDate) : 0;
            const bTime = b.uploadDate ? Date.parse(b.uploadDate) : 0;
            return aTime - bTime;
        });
    } else if (sortBy === 'highest_rated') {
        sorted.sort((a, b) => (b.likeCount ?? 0) - (a.likeCount ?? 0));
    } else {
        sorted.sort((a, b) => {
            const aTime = a.uploadDate ? Date.parse(a.uploadDate) : 0;
            const bTime = b.uploadDate ? Date.parse(b.uploadDate) : 0;
            return bTime - aTime;
        });
    }

    return sorted.map((photo, index) => ({ ...photo, position: index + 1 }));
}

export function toBusinessPhotoRecord(
    photo: ParsedPhotoData,
    locale: string,
    scrapedAt: string,
    photosUrl: string,
    contact?: {
        businessName?: string | null;
        businessPhone?: string | null;
        businessWebsite?: string | null;
    },
    includeUserInfo = false,
    includeBusinessContact = true,
): BusinessPhotoRecord {
    return {
        featureType: 'business_photos',
        locale,
        scrapedAt,
        url: photo.url || photosUrl,
        photoId: photo.photoId,
        encBizId: photo.encBizId,
        bizId: photo.bizId,
        businessName: includeBusinessContact
            ? (contact?.businessName ?? photo.businessName)
            : null,
        businessPhone: includeBusinessContact ? (contact?.businessPhone ?? null) : null,
        businessWebsite: includeBusinessContact ? (contact?.businessWebsite ?? null) : null,
        thumbnailUrl: photo.thumbnailUrl,
        caption: photo.caption,
        uploadDate: photo.uploadDate,
        author: includeUserInfo ? photo.author : null,
        category: photo.category,
        position: photo.position,
    };
}

export { PHOTOS_PER_HTML_PAGE };
