import type { FeatureType, PostRecord } from '../types.js';
import { absoluteRedditUrl, utcIsoFromUnix } from '../utils/fields.js';

type RawData = Record<string, unknown>;

function asString(value: unknown): string | null {
    return typeof value === 'string' && value.length ? value : null;
}

function asNumber(value: unknown): number | null {
    return typeof value === 'number' && !Number.isNaN(value) ? value : null;
}

function asBoolean(value: unknown): boolean | null {
    return typeof value === 'boolean' ? value : null;
}

export function parsePost(
    raw: RawData,
    featureType: FeatureType,
    options: {
        includeRaw?: boolean;
        position?: number;
        searchQuery?: string;
        matchedKeyword?: string;
    } = {},
): PostRecord {
    const createdUtc = asNumber(raw.created_utc);
    const id = asString(raw.id) ?? '';
    const fullname = asString(raw.name) ?? (id ? `t3_${id}` : '');

    return {
        featureType,
        id,
        fullname,
        title: asString(raw.title),
        selftext: asString(raw.selftext),
        url: asString(raw.url),
        permalink: absoluteRedditUrl(asString(raw.permalink)),
        subreddit: asString(raw.subreddit),
        author: asString(raw.author),
        createdUtc,
        createdAtISO: utcIsoFromUnix(createdUtc),
        score: asNumber(raw.score),
        ups: asNumber(raw.ups),
        numComments: asNumber(raw.num_comments),
        nsfw: asBoolean(raw.over_18),
        searchQuery: options.searchQuery ?? null,
        matchedKeyword: options.matchedKeyword ?? null,
        scrapedAt: new Date().toISOString(),
        raw: options.includeRaw ? raw : undefined,
    };
}

export function shouldIncludeNsfw(includeNsfw: boolean, raw: RawData): boolean {
    if (includeNsfw) return true;
    return !raw.over_18;
}

export function mapListingPosts(
    listing: { children?: Array<{ kind: string; data: RawData }> },
    featureType: FeatureType,
    options: {
        includeNsfw: boolean;
        includeRaw?: boolean;
        searchQuery?: string;
        matchedKeyword?: string;
        startPosition?: number;
    },
): PostRecord[] {
    const posts: PostRecord[] = [];
    let position = options.startPosition ?? 1;

    for (const child of listing.children ?? []) {
        if (child.kind !== 't3') continue;
        if (!shouldIncludeNsfw(options.includeNsfw, child.data)) continue;
        posts.push(
            parsePost(child.data, featureType, {
                includeRaw: options.includeRaw,
                position,
                searchQuery: options.searchQuery,
                matchedKeyword: options.matchedKeyword,
            }),
        );
        position += 1;
    }

    return posts;
}
