/**
 * Normalize upstream tweet objects to the canonical Tweet shape (LLM/MCP-friendly).
 *
 * List timelines are retweet-heavy, so this normalizer expands the retweeted and
 * quoted originals into lightweight refs and — for retweets — surfaces the
 * original tweet's engagement (the retweet "wrapper" reports zeroed like/view
 * counts, which are misleading to filter or rank on).
 */

import type { CanonicalTweet, TweetCard, TweetRef } from '../types.js';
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

function bool(value: unknown): boolean | null {
    return typeof value === 'boolean' ? value : null;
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

function normalizeCashtags(raw: unknown): string[] {
    if (!Array.isArray(raw)) return [];
    return raw
        .map((s) => {
            if (typeof s === 'string') return s.replace(/^\$/, '');
            if (s && typeof s === 'object' && 'text' in s) {
                return str((s as { text: unknown }).text)?.replace(/^\$/, '') ?? null;
            }
            return null;
        })
        .filter((s): s is string => Boolean(s));
}

function normalizeMentions(raw: unknown): CanonicalTweet['mentions'] {
    if (!Array.isArray(raw)) return [];
    return raw.map((m) => {
        if (!m || typeof m !== 'object') return { username: null, id: null, name: null };
        const o = m as Record<string, unknown>;
        return {
            username: str(o.username) ?? str(o.screen_name),
            id: str(o.id) ?? str(o.id_str),
            name: str(o.name),
        };
    });
}

function normalizeUrls(raw: unknown): CanonicalTweet['urls'] {
    if (!Array.isArray(raw)) return [];
    return raw.map((u) => {
        // Upstream may return plain expanded-URL strings or entity objects.
        if (typeof u === 'string') {
            const s = str(u);
            return { url: s, expandedUrl: s, displayUrl: s };
        }
        if (!u || typeof u !== 'object') return { url: null, expandedUrl: null, displayUrl: null };
        const o = u as Record<string, unknown>;
        const expanded = str(o.expanded_url) ?? str(o.expandedUrl);
        return {
            url: str(o.url) ?? expanded,
            expandedUrl: expanded ?? str(o.url),
            displayUrl: str(o.display_url) ?? str(o.displayUrl),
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
        const videoInfo =
            o.videoInfo && typeof o.videoInfo === 'object'
                ? (o.videoInfo as Record<string, unknown>)
                : null;
        // `duration` is seconds; `videoInfo.durationMillis` is milliseconds.
        const durationMs =
            num(o.duration_ms) ??
            num(o.durationMs) ??
            (videoInfo ? num(videoInfo.durationMillis) : null) ??
            (num(o.duration) !== null ? (num(o.duration) as number) * 1000 : null);
        return {
            type: str(o.type),
            url: str(o.url) ?? str(o.media_url_https),
            previewUrl:
                str(o.thumbnailUrl) ??
                str(o.previewUrl) ??
                str(o.preview_image_url) ??
                str(o.media_url_https),
            width: num(o.width),
            height: num(o.height),
            durationMs,
            altText: str(o.altText) ?? str(o.ext_alt_text),
        };
    });
}

function normalizeCard(raw: unknown): TweetCard | null {
    if (!raw || typeof raw !== 'object') return null;
    const o = raw as Record<string, unknown>;
    const bv =
        o.bindingValues && typeof o.bindingValues === 'object'
            ? (o.bindingValues as Record<string, unknown>)
            : {};
    const card: TweetCard = {
        title: str(bv.title),
        description: str(bv.description),
        domain: str(bv.domain),
        url: str(o.url),
        thumbnailUrl: str(bv.thumbnailImageUrl),
    };
    if (!card.title && !card.description && !card.domain && !card.url && !card.thumbnailUrl) {
        return null;
    }
    return card;
}

/** Build a lightweight ref from a nested (retweeted/quoted) tweet object. */
function toTweetRef(raw: unknown): TweetRef | null {
    if (!raw || typeof raw !== 'object') return null;
    const flat = flattenTweetRaw(raw as Record<string, unknown>);
    const id = extractTweetId(flat);
    const authorRaw = flat.author;
    const author = authorRaw ? normalizeUser(authorRaw) : null;
    const username = author?.username ?? null;
    return {
        id,
        url: buildTweetUrl(username, id),
        text: str(flat.text) ?? str(flat.full_text),
        authorUsername: username,
        authorName: author?.displayName ?? null,
        likeCount: num(flat.likeCount) ?? num(flat.favorite_count),
        retweetCount: num(flat.retweetCount) ?? num(flat.retweet_count),
        replyCount: num(flat.replyCount) ?? num(flat.reply_count),
        quoteCount: num(flat.quoteCount) ?? num(flat.quote_count),
        viewCount: num(flat.viewCount) ?? num(flat.view_count),
        createdAt: str(flat.createdAt) ?? str(flat.created_at),
    };
}

export function normalizeTweet(raw: unknown): CanonicalTweet {
    if (!raw || typeof raw !== 'object') {
        return emptyTweet();
    }

    const flat = flattenTweetRaw(raw as Record<string, unknown>);
    const id = extractTweetId(flat);
    const authorRaw = flat.author;
    const author = authorRaw ? normalizeUser(authorRaw) : null;
    const username = author?.username ?? null;

    const tweetType = str(flat.type) ?? 'tweet';

    const replyTo = flat.replyTo;
    let inReplyToTweetId: string | null = null;
    let inReplyToUsername: string | null = null;
    if (replyTo && typeof replyTo === 'object') {
        const r = replyTo as Record<string, unknown>;
        inReplyToTweetId = str(r.tweetId) ?? str(r.tweet_id);
        inReplyToUsername = str(r.username) ?? str(r.screen_name);
    }
    inReplyToTweetId =
        inReplyToTweetId ?? str(flat.in_reply_to_status_id) ?? str(flat.inReplyToStatusId);
    inReplyToUsername = inReplyToUsername ?? str(flat.in_reply_to_screen_name);

    const retweetedTweet = toTweetRef(flat.retweetedTweet);
    const quotedTweet = toTweetRef(flat.quotedTweet);

    const extended = flat.extended_entities;
    const mediaSource =
        flat.media ??
        (extended && typeof extended === 'object'
            ? (extended as Record<string, unknown>).media
            : undefined);

    const isRetweet = tweetType === 'retweet' || Boolean(retweetedTweet);
    const isQuote = tweetType === 'quote' || Boolean(quotedTweet && !retweetedTweet);

    // For retweets the wrapper's engagement is zeroed/misleading — prefer the
    // original tweet's counts so filtering and ranking reflect real reach.
    const useOriginal = isRetweet && retweetedTweet;
    const likeCount = useOriginal
        ? retweetedTweet!.likeCount
        : num(flat.likeCount) ?? num(flat.favorite_count) ?? num(flat.favoriteCount);
    const retweetCount = useOriginal
        ? retweetedTweet!.retweetCount
        : num(flat.retweetCount) ?? num(flat.retweet_count);
    const replyCount = useOriginal
        ? retweetedTweet!.replyCount
        : num(flat.replyCount) ?? num(flat.reply_count);
    const quoteCount = useOriginal
        ? retweetedTweet!.quoteCount
        : num(flat.quoteCount) ?? num(flat.quote_count);
    const viewCount = useOriginal
        ? retweetedTweet!.viewCount
        : num(flat.viewCount) ?? num(flat.view_count);

    return {
        id,
        url: buildTweetUrl(username, id),
        text: str(flat.text) ?? str(flat.full_text),
        lang: str(flat.lang),
        createdAt: str(flat.createdAt) ?? str(flat.created_at),
        type: tweetType,
        source: str(flat.source),
        conversationId: str(flat.conversationId) ?? str(flat.conversation_id_str),
        inReplyToTweetId,
        inReplyToUsername,
        quotedTweetId:
            quotedTweet?.id ?? str(flat.quotedTweetId) ?? str(flat.quoted_status_id_str),
        retweetedTweetId: retweetedTweet?.id ?? null,
        likeCount,
        replyCount,
        retweetCount,
        quoteCount,
        bookmarkCount: num(flat.bookmarkCount) ?? num(flat.bookmark_count),
        viewCount,
        hashtags: normalizeHashtags(flat.hashtags),
        cashtags: normalizeCashtags(flat.symbols ?? flat.cashtags),
        mentions: normalizeMentions(flat.mentions),
        urls: normalizeUrls(flat.urls),
        media: normalizeMedia(mediaSource),
        possiblySensitive: bool(flat.possiblySensitive) ?? bool(flat.possibly_sensitive),
        isEdited: bool(flat.isEdited),
        hasAiGeneratedMedia: bool(flat.hasAIGeneratedMedia) ?? bool(flat.hasAiGeneratedMedia),
        isPromoted: bool(flat.isPromoted),
        card: normalizeCard(flat.card),
        isReply: tweetType === 'reply' || Boolean(inReplyToTweetId),
        isRetweet,
        isQuote,
        retweetedTweet,
        quotedTweet,
        author,
        authorUsername: username,
    };
}

export function emptyTweet(): CanonicalTweet {
    return {
        id: null,
        url: null,
        text: null,
        lang: null,
        createdAt: null,
        type: null,
        source: null,
        conversationId: null,
        inReplyToTweetId: null,
        inReplyToUsername: null,
        quotedTweetId: null,
        retweetedTweetId: null,
        likeCount: null,
        replyCount: null,
        retweetCount: null,
        quoteCount: null,
        bookmarkCount: null,
        viewCount: null,
        hashtags: [],
        cashtags: [],
        mentions: [],
        urls: [],
        media: [],
        possiblySensitive: null,
        isEdited: null,
        hasAiGeneratedMedia: null,
        isPromoted: null,
        card: null,
        isReply: false,
        isRetweet: false,
        isQuote: false,
        retweetedTweet: null,
        quotedTweet: null,
        author: null,
        authorUsername: null,
    };
}
