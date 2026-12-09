/**
 * Normalize upstream tweet objects to canonical Tweet shape (LLM/MCP-friendly).
 */

import type { CanonicalTweet, FeatureType } from '../types.js';
import { normalizeUser } from './user.js';

function num(value: unknown): number | null {
    if (value === null || value === undefined) return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
}

function str(value: unknown): string | null {
    if (value === null || value === undefined) return null;
    const s = String(value).trim();
    return s || null;
}

function flattenTweetRaw(raw: Record<string, unknown>): Record<string, unknown> {
    let merged: Record<string, unknown> = { ...raw };
    for (let i = 0; i < 8; i++) {
        let changed = false;
        const innerTweet = merged.tweet;
        if (innerTweet && typeof innerTweet === 'object') {
            merged = { ...(innerTweet as Record<string, unknown>), ...merged };
            changed = true;
        }
        const result = merged.result;
        if (result && typeof result === 'object') {
            merged = { ...(result as Record<string, unknown>), ...merged };
            changed = true;
        }
        if (!changed) break;
    }
    const legacy = merged.legacy;
    if (legacy && typeof legacy === 'object') {
        merged = { ...(legacy as Record<string, unknown>), ...merged };
    }
    return merged;
}

export function extractTweetId(raw: Record<string, unknown>): string | null {
    return str(raw.id) ?? str(raw.id_str) ?? str(raw.rest_id);
}

export function buildTweetUrl(username: string | null, tweetId: string | null): string | null {
    if (!tweetId) return null;
    if (username) return `https://x.com/${username.replace(/^@+/, '')}/status/${tweetId}`;
    return `https://x.com/i/status/${tweetId}`;
}

function normalizeHashtags(raw: unknown): string[] {
    if (!Array.isArray(raw)) return [];
    return raw
        .map((h) => {
            if (typeof h === 'string') return h.replace(/^#/, '');
            if (h && typeof h === 'object' && 'text' in h) {
                return str((h as { text: unknown }).text)?.replace(/^#/, '') ?? null;
            }
            return null;
        })
        .filter((h): h is string => Boolean(h));
}

function normalizeMentions(raw: unknown): CanonicalTweet['mentions'] {
    if (!Array.isArray(raw)) return [];
    return raw.map((m) => {
        if (!m || typeof m !== 'object') return { username: null, id: null };
        const o = m as Record<string, unknown>;
        return {
            username: str(o.username) ?? str(o.screen_name),
            id: str(o.id) ?? str(o.id_str),
        };
    });
}

function normalizeUrls(raw: unknown): CanonicalTweet['urls'] {
    if (!Array.isArray(raw)) return [];
    return raw.map((u) => {
        if (!u || typeof u !== 'object') return { url: null, expandedUrl: null };
        const o = u as Record<string, unknown>;
        return {
            url: str(o.url),
            expandedUrl: str(o.expanded_url) ?? str(o.expandedUrl),
        };
    });
}

function normalizeMedia(raw: unknown): CanonicalTweet['media'] {
    if (!Array.isArray(raw)) return [];
    return raw.map((m) => {
        if (!m || typeof m !== 'object') {
            return {
                type: null,
                url: null,
                previewUrl: null,
                width: null,
                height: null,
                durationMs: null,
                altText: null,
            };
        }
        const o = m as Record<string, unknown>;
        return {
            type: str(o.type),
            url: str(o.url) ?? str(o.media_url_https),
            previewUrl: str(o.previewUrl) ?? str(o.preview_image_url),
            width: num(o.width),
            height: num(o.height),
            durationMs: num(o.duration_ms) ?? num(o.durationMs),
            altText: str(o.altText) ?? str(o.ext_alt_text),
        };
    });
}

export interface NormalizeTweetOptions {
    featureType: FeatureType;
    inputRef?: string | null;
    query?: string | null;
    includeRaw?: boolean;
    scrapedAt?: string;
}

export function normalizeTweet(raw: unknown, options: NormalizeTweetOptions): CanonicalTweet {
    const scrapedAt = options.scrapedAt ?? new Date().toISOString();

    if (!raw || typeof raw !== 'object') {
        return emptyTweet(options.featureType, scrapedAt, options);
    }

    const flat = flattenTweetRaw(raw as Record<string, unknown>);
    const id = extractTweetId(flat);
    const authorRaw = flat.author;
    const author = authorRaw ? normalizeUser(authorRaw) : null;
    const username = author?.username ?? null;

    const tweetType = str(flat.type) ?? 'tweet';
    const replyTo = flat.replyTo;
    let inReplyToTweetId: string | null = null;
    if (replyTo && typeof replyTo === 'object') {
        inReplyToTweetId = str((replyTo as Record<string, unknown>).tweetId);
    }
    inReplyToTweetId =
        inReplyToTweetId ?? str(flat.in_reply_to_status_id) ?? str(flat.inReplyToStatusId);

    const reactionContext =
        flat.reactionContext && typeof flat.reactionContext === 'object'
            ? (flat.reactionContext as Record<string, unknown>)
            : null;

    const extended = flat.extended_entities;
    const mediaSource =
        flat.media ??
        (extended && typeof extended === 'object'
            ? (extended as Record<string, unknown>).media
            : undefined);

    const record: CanonicalTweet = {
        featureType: options.featureType,
        scrapedAt,
        sourceUrl: buildTweetUrl(username, id),
        inputRef: options.inputRef ?? options.query ?? null,
        id,
        url: buildTweetUrl(username, id),
        text: str(flat.text) ?? str(flat.full_text),
        lang: str(flat.lang),
        createdAt: str(flat.createdAt) ?? str(flat.created_at),
        type: tweetType,
        conversationId: str(flat.conversationId) ?? str(flat.conversation_id_str),
        inReplyToTweetId,
        quotedTweetId: str(flat.quotedTweetId) ?? str(flat.quoted_status_id_str),
        likeCount: num(flat.likeCount) ?? num(flat.favorite_count) ?? num(flat.favoriteCount),
        replyCount: num(flat.replyCount) ?? num(flat.reply_count),
        retweetCount: num(flat.retweetCount) ?? num(flat.retweet_count),
        quoteCount: num(flat.quoteCount) ?? num(flat.quote_count),
        bookmarkCount: num(flat.bookmarkCount) ?? num(flat.bookmark_count),
        viewCount: num(flat.viewCount) ?? num(flat.view_count),
        hashtags: normalizeHashtags(flat.hashtags),
        mentions: normalizeMentions(flat.mentions),
        urls: normalizeUrls(flat.urls),
        media: normalizeMedia(mediaSource),
        isReply: tweetType === 'reply' || Boolean(inReplyToTweetId),
        isRetweet: tweetType === 'retweet',
        isQuote: tweetType === 'quote',
        reactionContext,
        author,
        authorUsername: username,
        query: options.query ?? null,
    };

    if (options.includeRaw) record.raw = raw;
    return record;
}

export function emptyTweet(
    featureType: FeatureType,
    scrapedAt: string,
    options: Pick<NormalizeTweetOptions, 'inputRef' | 'query' | 'includeRaw'> = {},
): CanonicalTweet {
    return {
        featureType,
        scrapedAt,
        sourceUrl: null,
        inputRef: options.inputRef ?? options.query ?? null,
        id: null,
        url: null,
        text: null,
        lang: null,
        createdAt: null,
        type: null,
        conversationId: null,
        inReplyToTweetId: null,
        quotedTweetId: null,
        likeCount: null,
        replyCount: null,
        retweetCount: null,
        quoteCount: null,
        bookmarkCount: null,
        viewCount: null,
        hashtags: [],
        mentions: [],
        urls: [],
        media: [],
        isReply: false,
        isRetweet: false,
        isQuote: false,
        reactionContext: null,
        author: null,
        authorUsername: null,
        query: options.query ?? null,
        ...(options.includeRaw ? { raw: null } : {}),
    };
}

export function flattenDetailsByIds(payload: unknown): Record<string, unknown>[] {
    if (!payload || typeof payload !== 'object') return [];
    const obj = payload as Record<string, unknown>;
    const data = obj.data;
    const collected: Record<string, unknown>[] = [];

    const consider = (cell: unknown) => {
        if (!cell || typeof cell !== 'object') return;
        const flat = flattenTweetRaw(cell as Record<string, unknown>);
        if (extractTweetId(flat)) collected.push(flat);
    };

    if (data === undefined || data === null) return [];

    if (Array.isArray(data)) {
        for (const cell of data) consider(cell);
    } else if (typeof data === 'object') {
        const d = data as Record<string, unknown>;
        let nested = false;
        for (const key of ['tweets', 'items', 'results', 'statuses'] as const) {
            const arr = d[key];
            if (Array.isArray(arr)) {
                nested = true;
                for (const cell of arr) consider(cell);
            }
        }
        if (!collected.length && !nested) {
            for (const v of Object.values(d)) {
                if (Array.isArray(v)) for (const cell of v) consider(cell);
                else consider(v);
            }
        }
        if (!collected.length) consider(d);
    }

    const seen = new Map<string, Record<string, unknown>>();
    for (const row of collected) {
        const id = extractTweetId(row);
        if (id && !seen.has(id)) seen.set(id, row);
    }
    return [...seen.values()];
}
