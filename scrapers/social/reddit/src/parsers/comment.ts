import type { AwardRecord, CommentRecord, FeatureType } from '../types.js';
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

export function parseComment(
    raw: RawData,
    featureType: FeatureType,
    options: {
        depth?: number;
        includeRaw?: boolean;
        matchedKeyword?: string;
        sourceUrl?: string;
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
        bodyHtml: asString(raw.body_html),
        author: asString(raw.author),
        authorFullname: asString(raw.author_fullname),
        score: asNumber(raw.score),
        ups: asNumber(raw.ups),
        createdUtc,
        createdAtISO: utcIsoFromUnix(createdUtc),
        edited: raw.edited === false ? false : asNumber(raw.edited) ?? true,
        depth: options.depth ?? asNumber(raw.depth),
        isSubmitter: asBoolean(raw.is_submitter),
        distinguished: asString(raw.distinguished),
        stickied: asBoolean(raw.stickied),
        scoreHidden: asBoolean(raw.score_hidden),
        controversiality: asNumber(raw.controversiality),
        permalink: absoluteRedditUrl(asString(raw.permalink)),
        totalAwardsReceived: asNumber(raw.total_awards_received),
        awards: parseAwardsFromComment(raw),
        matchedKeyword: options.matchedKeyword ?? null,
        sourceUrl: options.sourceUrl ?? null,
        scrapedAt: new Date().toISOString(),
        raw: options.includeRaw ? raw : undefined,
    };
}

function parseAwardsFromComment(raw: RawData): AwardRecord[] {
    const awards = raw.all_awardings;
    if (!Array.isArray(awards)) return [];
    return awards
        .map((entry) => {
            const award = entry as RawData;
            return {
                name: asString(award.name) ?? 'unknown',
                count: asNumber(award.count) ?? 0,
                iconUrl: asString(award.icon_url) ?? asString(award.icon_url_128),
            };
        })
        .filter((award) => award.count > 0);
}

export interface ParsedCommentsResult {
    flat: CommentRecord[];
    nested: CommentRecord[];
    moreIds: string[];
}

export function parseCommentListing(
    listing: { children?: Array<{ kind: string; data: RawData }> },
    featureType: FeatureType,
    options: {
        depth?: number;
        includeRaw?: boolean;
        matchedKeyword?: string;
        sourceUrl?: string;
    } = {},
): ParsedCommentsResult {
    const flat: CommentRecord[] = [];
    const nested: CommentRecord[] = [];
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
        flat.push(...parsed.flat);
        nested.push(...parsed.nested);
    }

    return { flat, nested, moreIds };
}

function parseCommentTree(
    raw: RawData,
    featureType: FeatureType,
    depth: number,
    options: {
        includeRaw?: boolean;
        matchedKeyword?: string;
        sourceUrl?: string;
    },
): { flat: CommentRecord[]; nested: CommentRecord[] } {
    const comment = parseComment(raw, featureType, { ...options, depth });
    const flat: CommentRecord[] = [comment];
    const nestedComment: CommentRecord = { ...comment, replies: [] };

    const replies = raw.replies as { data?: { children?: Array<{ kind: string; data: RawData }> } } | string | undefined;
    if (replies && typeof replies === 'object' && replies.data?.children) {
        for (const child of replies.data.children) {
            if (child.kind === 'more') continue;
            if (child.kind !== 't1') continue;
            const nested = parseCommentTree(child.data, featureType, depth + 1, options);
            flat.push(...nested.flat);
            nestedComment.replies!.push(...nested.nested);
        }
    }

    return { flat, nested: [nestedComment] };
}
