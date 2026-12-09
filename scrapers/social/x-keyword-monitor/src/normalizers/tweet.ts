/**
 * Normalize upstream tweet objects to a canonical Tweet shape (LLM/MCP-friendly).
 *
 * Handles the flat "Latest" envelope and the "Top" envelope (items wrapped as
 * { type, content: {...} }), plus legacy `tweet`/`result`/`legacy` nesting.
 * Quoted and retweeted tweets are embedded in full, recursively (depth-guarded).
 */

import type {
    CanonicalCard,
    CanonicalCommunity,
    CanonicalMedia,
    CanonicalMention,
    CanonicalPlace,
    CanonicalPoll,
    CanonicalTweet,
    CanonicalTweetCore,
    CanonicalUrl,
    FeatureType,
    MediaVariant,
    TweetRef,
} from '../types.js';
import { normalizeUser } from './user.js';

const MAX_NEST_DEPTH = 3;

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

function boolOr(value: unknown, fallback = false): boolean {
    return typeof value === 'boolean' ? value : fallback;
}

/** Unwrap `content`/`tweet`/`result` envelopes and merge `legacy` up. */
function flattenTweetRaw(raw: Record<string, unknown>): Record<string, unknown> {
    let merged: Record<string, unknown> = { ...raw };
    for (let i = 0; i < 8; i++) {
        let changed = false;
        for (const key of ['content', 'tweet', 'result'] as const) {
            const inner = merged[key];
            if (inner && typeof inner === 'object' && !Array.isArray(inner)) {
                merged = { ...(inner as Record<string, unknown>), ...merged };
                changed = true;
            }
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

/** Cashtags: strings like "TSLA" or objects like { text: "TSLA" }. */
function normalizeSymbols(raw: unknown): string[] {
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

function normalizeMentions(raw: unknown): CanonicalMention[] {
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

/** URLs may be plain strings or entity objects. */
function normalizeUrls(raw: unknown): CanonicalUrl[] {
    if (!Array.isArray(raw)) return [];
    return raw.map((u) => {
        if (typeof u === 'string') {
            return { url: u, expandedUrl: u, displayUrl: null };
        }
        if (!u || typeof u !== 'object') return { url: null, expandedUrl: null, displayUrl: null };
        const o = u as Record<string, unknown>;
        const expanded = str(o.expanded_url) ?? str(o.expandedUrl);
        return {
            url: str(o.url) ?? expanded,
            expandedUrl: expanded,
            displayUrl: str(o.display_url) ?? str(o.displayUrl),
        };
    });
}

function normalizeVariants(raw: unknown): MediaVariant[] {
    if (!raw || typeof raw !== 'object') return [];
    const variants = (raw as Record<string, unknown>).variants;
    if (!Array.isArray(variants)) return [];
    return variants
        .map((v) => {
            if (!v || typeof v !== 'object') return null;
            const o = v as Record<string, unknown>;
            return {
                bitrate: num(o.bitrate),
                contentType: str(o.contentType) ?? str(o.content_type),
                url: str(o.url),
            };
        })
        .filter((v): v is MediaVariant => v !== null)
        .sort((a, b) => (b.bitrate ?? 0) - (a.bitrate ?? 0));
}

function normalizeAspectRatio(raw: unknown): [number, number] | null {
    if (Array.isArray(raw) && raw.length === 2) {
        const a = num(raw[0]);
        const b = num(raw[1]);
        if (a !== null && b !== null) return [a, b];
    }
    return null;
}

function normalizeMedia(raw: unknown): CanonicalMedia[] {
    if (!Array.isArray(raw)) return [];
    return raw.map((m) => {
        if (!m || typeof m !== 'object') {
            return {
                type: null,
                url: null,
                previewUrl: null,
                displayUrl: null,
                expandedUrl: null,
                width: null,
                height: null,
                aspectRatio: null,
                durationMs: null,
                altText: null,
                sensitiveMedia: null,
                variants: [],
            };
        }
        const o = m as Record<string, unknown>;
        const videoInfo = o.videoInfo;
        const durationMs =
            (videoInfo && typeof videoInfo === 'object'
                ? num((videoInfo as Record<string, unknown>).durationMillis)
                : null) ??
            num(o.duration_ms) ??
            num(o.durationMs) ??
            (num(o.duration) !== null ? (num(o.duration) as number) * 1000 : null);
        return {
            type: str(o.type),
            url: str(o.url) ?? str(o.media_url_https),
            previewUrl:
                str(o.thumbnailUrl) ?? str(o.previewUrl) ?? str(o.preview_image_url),
            displayUrl: str(o.displayUrl) ?? str(o.display_url),
            expandedUrl: str(o.expandedUrl) ?? str(o.expanded_url),
            width: num(o.width),
            height: num(o.height),
            aspectRatio: normalizeAspectRatio(o.aspectRatio),
            durationMs,
            altText: str(o.altText) ?? str(o.ext_alt_text),
            sensitiveMedia: typeof o.sensitiveMedia === 'boolean' ? o.sensitiveMedia : null,
            variants: normalizeVariants(videoInfo),
        };
    });
}

function normalizePoll(raw: unknown): CanonicalPoll | null {
    if (!raw || typeof raw !== 'object') return null;
    const o = raw as Record<string, unknown>;
    const optionsRaw = Array.isArray(o.options) ? o.options : [];
    const options = optionsRaw.map((opt) => {
        const p = (opt ?? {}) as Record<string, unknown>;
        return {
            label: str(p.label),
            voteCount: num(p.voteCount) ?? num(p.votes),
            percentage: num(p.percentage),
        };
    });
    return {
        id: str(o.id),
        options,
        totalVotes: num(o.totalVotes) ?? num(o.voteCount),
        votingStatus: str(o.votingStatus),
        endDatetime: str(o.endDatetime) ?? str(o.endTime),
        durationMinutes: num(o.durationMinutes),
        isFinalized: typeof o.isFinalized === 'boolean' ? o.isFinalized : null,
    };
}

function normalizeCard(raw: unknown): CanonicalCard | null {
    if (!raw || typeof raw !== 'object') return null;
    const o = raw as Record<string, unknown>;
    const bv =
        o.bindingValues && typeof o.bindingValues === 'object'
            ? (o.bindingValues as Record<string, unknown>)
            : {};
    const title = str(bv.title);
    const description = str(bv.description);
    const domain = str(bv.domain) ?? str(o.vanityUrl);
    const imageUrl = str(o.imageUrl) ?? str(bv.thumbnailImageUrl);
    const name = str(o.name);
    const url = str(o.url);
    // Drop empty cards (some payloads carry a hollow placeholder card).
    if (!title && !description && !domain && !imageUrl && !name && !url) return null;
    return {
        name,
        url,
        title,
        description,
        domain,
        imageUrl,
        appName: str(bv.appName),
    };
}

function normalizePlace(raw: unknown): CanonicalPlace | null {
    if (!raw || typeof raw !== 'object') return null;
    const o = raw as Record<string, unknown>;
    return {
        id: str(o.id),
        name: str(o.name),
        fullName: str(o.fullName) ?? str(o.full_name),
        country: str(o.country),
        countryCode: str(o.countryCode) ?? str(o.country_code),
        placeType: str(o.placeType) ?? str(o.place_type),
    };
}

function normalizeCommunity(
    communityId: unknown,
    communityResults: unknown,
): CanonicalCommunity | null {
    const id = str(communityId);
    let name: string | null = null;
    if (communityResults && typeof communityResults === 'object') {
        const r = communityResults as Record<string, unknown>;
        const inner = (r.result ?? r) as Record<string, unknown>;
        name = str(inner.name);
    }
    if (!id && !name) return null;
    return { id, name };
}

function normalizeReplyTo(raw: unknown): TweetRef | null {
    if (!raw || typeof raw !== 'object') return null;
    const o = raw as Record<string, unknown>;
    return {
        tweetId: str(o.tweetId) ?? str(o.tweet_id),
        userId: str(o.userId) ?? str(o.user_id),
        username: str(o.username) ?? str(o.screen_name),
    };
}

function round4(n: number): number {
    return Math.round(n * 10_000) / 10_000;
}

/** Build the shared tweet core (used by top-level records and nested tweets). */
function normalizeTweetCore(
    raw: unknown,
    now: number,
    depth: number,
): CanonicalTweetCore | null {
    if (!raw || typeof raw !== 'object') return null;

    const flat = flattenTweetRaw(raw as Record<string, unknown>);
    const id = extractTweetId(flat);
    const author = flat.author ? normalizeUser(flat.author, now) : null;
    const username = author?.username ?? null;

    const tweetType = str(flat.type) ?? 'tweet';
    const replyTo = normalizeReplyTo(flat.replyTo);
    let inReplyToTweetId = replyTo?.tweetId ?? null;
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
    const media = normalizeMedia(mediaSource);

    const hashtags = normalizeHashtags(flat.hashtags);
    const symbols = normalizeSymbols(flat.symbols);
    const urls = normalizeUrls(flat.urls);
    const poll = normalizePoll(flat.poll);
    const card = normalizeCard(flat.card);

    const likeCount = num(flat.likeCount) ?? num(flat.favorite_count) ?? num(flat.favoriteCount);
    const replyCount = num(flat.replyCount) ?? num(flat.reply_count);
    const retweetCount = num(flat.retweetCount) ?? num(flat.retweet_count);
    const quoteCount = num(flat.quoteCount) ?? num(flat.quote_count);
    const bookmarkCount = num(flat.bookmarkCount) ?? num(flat.bookmark_count);
    const viewCount = num(flat.viewCount) ?? num(flat.view_count);

    const counts = [likeCount, replyCount, retweetCount, quoteCount, bookmarkCount];
    const hasAnyCount = counts.some((c) => c !== null);
    const engagementTotal = hasAnyCount
        ? counts.reduce<number>((sum, c) => sum + (c ?? 0), 0)
        : null;
    const engagementRate =
        engagementTotal !== null && viewCount !== null && viewCount > 0
            ? round4(engagementTotal / viewCount)
            : null;

    const quotedTweet =
        depth < MAX_NEST_DEPTH ? normalizeTweetCore(flat.quotedTweet, now, depth + 1) : null;
    const retweetedTweet =
        depth < MAX_NEST_DEPTH ? normalizeTweetCore(flat.retweetedTweet, now, depth + 1) : null;

    const mediaTypes = [...new Set(media.map((m) => m.type).filter((t): t is string => Boolean(t)))];

    return {
        id,
        url: buildTweetUrl(username, id),
        text: str(flat.text) ?? str(flat.full_text),
        lang: str(flat.lang),
        createdAt: str(flat.createdAt) ?? str(flat.created_at),
        source: str(flat.source),
        type: tweetType,
        conversationId: str(flat.conversationId) ?? str(flat.conversation_id_str),
        inReplyToTweetId,
        quotedTweetId:
            str(flat.quotedTweetId) ??
            str(flat.quoted_status_id_str) ??
            (quotedTweet?.id ?? null),
        retweetedTweetId: retweetedTweet?.id ?? str(flat.retweetedTweetId) ?? null,
        replyTo,
        likeCount,
        replyCount,
        retweetCount,
        quoteCount,
        bookmarkCount,
        viewCount,
        engagementTotal,
        engagementRate,
        hashtags,
        symbols,
        mentions: normalizeMentions(flat.mentions),
        urls,
        media,
        poll,
        card,
        place: normalizePlace(flat.place),
        community: normalizeCommunity(flat.communityId, flat.communityResults),
        isReply: tweetType === 'reply' || Boolean(inReplyToTweetId),
        isRetweet: tweetType === 'retweet' || retweetedTweet !== null,
        isQuote: tweetType === 'quote' || quotedTweet !== null,
        isEdited: boolOr(flat.isEdited),
        possiblySensitive: boolOr(flat.possiblySensitive),
        isPaidPromotion: boolOr(flat.isPaidPromotion),
        isPromoted: boolOr(flat.isPromoted),
        hasAIGeneratedMedia: boolOr(flat.hasAIGeneratedMedia),
        hasBirdwatchNotes: boolOr(flat.hasBirdwatchNotes),
        isTranslatable: boolOr(flat.isTranslatable),
        translatedText: str(flat.translatedText),
        hasMedia: media.length > 0,
        mediaTypes,
        hasLinks: urls.length > 0 || card !== null,
        hasPoll: poll !== null,
        hasCard: card !== null,
        reactionContext,
        author,
        authorUsername: username,
        quotedTweet,
        retweetedTweet,
    };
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
    const now = Date.parse(scrapedAt) || Date.now();
    const core = normalizeTweetCore(raw, now, 0) ?? emptyCore();

    const record: CanonicalTweet = {
        featureType: options.featureType,
        scrapedAt,
        sourceUrl: core.url,
        inputRef: options.inputRef ?? options.query ?? null,
        ...core,
        query: options.query ?? null,
    };

    if (options.includeRaw) record.raw = raw;
    return record;
}

function emptyCore(): CanonicalTweetCore {
    return {
        id: null,
        url: null,
        text: null,
        lang: null,
        createdAt: null,
        source: null,
        type: null,
        conversationId: null,
        inReplyToTweetId: null,
        quotedTweetId: null,
        retweetedTweetId: null,
        replyTo: null,
        likeCount: null,
        replyCount: null,
        retweetCount: null,
        quoteCount: null,
        bookmarkCount: null,
        viewCount: null,
        engagementTotal: null,
        engagementRate: null,
        hashtags: [],
        symbols: [],
        mentions: [],
        urls: [],
        media: [],
        poll: null,
        card: null,
        place: null,
        community: null,
        isReply: false,
        isRetweet: false,
        isQuote: false,
        isEdited: false,
        possiblySensitive: false,
        isPaidPromotion: false,
        isPromoted: false,
        hasAIGeneratedMedia: false,
        hasBirdwatchNotes: false,
        isTranslatable: false,
        translatedText: null,
        hasMedia: false,
        mediaTypes: [],
        hasLinks: false,
        hasPoll: false,
        hasCard: false,
        reactionContext: null,
        author: null,
        authorUsername: null,
        quotedTweet: null,
        retweetedTweet: null,
    };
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
        ...emptyCore(),
        query: options.query ?? null,
        ...(options.includeRaw ? { raw: null } : {}),
    };
}
