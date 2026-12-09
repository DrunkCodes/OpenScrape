import type { CommentRecord, FeatureType } from '../types.js';
import { absoluteRedditUrl, utcIsoFromUnix } from '../utils/fields.js';

type RawData = Record<string, unknown>;

function asString(value: unknown): string | null {
    return typeof value === 'string' && value.length ? value : null;
}

function asNumber(value: unknown): number | null {
    return typeof value === 'number' && !Number.isNaN(value) ? value : null;
}

export function parseComment(
    raw: RawData,
    featureType: FeatureType,
    options: {
        depth?: number;
        includeRaw?: boolean;
        matchedKeyword?: string;
    } = {},
): CommentRecord {
    const createdUtc = asNumber(raw.created_utc);
    const id = asString(raw.id) ?? '';
    const fullname = asString(raw.name) ?? (id ? `t1_${id}` : '');

    return {
        featureType,
        id,
        fullname,
        postId: asString(raw.link_id),
        parentId: asString(raw.parent_id),
        subreddit: asString(raw.subreddit),
        body: asString(raw.body),
        author: asString(raw.author),
        score: asNumber(raw.score),
        ups: asNumber(raw.ups),
        createdUtc,
        createdAtISO: utcIsoFromUnix(createdUtc),
        depth: options.depth ?? asNumber(raw.depth),
        permalink: absoluteRedditUrl(asString(raw.permalink)),
        matchedKeyword: options.matchedKeyword ?? null,
        scrapedAt: new Date().toISOString(),
        raw: options.includeRaw ? raw : undefined,
    };
}

export interface ParsedCommentsResult {
    flat: CommentRecord[];
    moreIds: string[];
}

export function parseCommentListing(
    listing: { children?: Array<{ kind: string; data: RawData }> },
    featureType: FeatureType,
    options: {
        depth?: number;
        includeRaw?: boolean;
        matchedKeyword?: string;
    } = {},
): ParsedCommentsResult {
    const flat: CommentRecord[] = [];
    const moreIds: string[] = [];

    for (const child of listing.children ?? []) {
        if (child.kind === 'more') {
            const ids = child.data?.children;
            if (Array.isArray(ids)) {
                moreIds.push(...ids.map(String));
            }
            continue;
        }

        if (child.kind !== 't1') continue;
        const parsed = parseCommentTree(child.data, featureType, options.depth ?? 0, options);
        flat.push(...parsed);
    }

    return { flat, moreIds };
}

function parseCommentTree(
    raw: RawData,
    featureType: FeatureType,
    depth: number,
    options: {
        includeRaw?: boolean;
        matchedKeyword?: string;
    },
): CommentRecord[] {
    const comment = parseComment(raw, featureType, { ...options, depth });
    const flat: CommentRecord[] = [comment];

    const replies = raw.replies as { data?: { children?: Array<{ kind: string; data: RawData }> } } | string | undefined;
    if (replies && typeof replies === 'object' && replies.data?.children) {
        for (const child of replies.data.children) {
            if (child.kind === 'more') continue;
            if (child.kind !== 't1') continue;
            flat.push(...parseCommentTree(child.data, featureType, depth + 1, options));
        }
    }

    return flat;
}
