/**
 * Client-side tweet filters for list timelines. Every filter is optional; an
 * unset filter never excludes a tweet. Applied after normalization so they
 * work uniformly regardless of the upstream shape.
 */

import type { CanonicalTweet, TweetFilters } from '../types.js';

function toEpoch(value: string): number | null {
    if (!value) return null;
    const ms = Date.parse(value);
    return Number.isNaN(ms) ? null : ms;
}

export function passesTweetFilters(tweet: CanonicalTweet, f: TweetFilters): boolean {
    if (f.language) {
        const lang = (tweet.lang ?? '').toLowerCase();
        const want = f.language.toLowerCase();
        if (lang && lang !== want && !lang.startsWith(`${want}-`)) return false;
    }

    if (f.minLikes > 0 && (tweet.likeCount ?? 0) < f.minLikes) return false;
    if (f.minRetweets > 0 && (tweet.retweetCount ?? 0) < f.minRetweets) return false;
    if (f.minReplies > 0 && (tweet.replyCount ?? 0) < f.minReplies) return false;

    if (f.excludeRetweets && tweet.isRetweet) return false;
    if (f.excludeReplies && tweet.isReply) return false;

    if (f.onlyVerifiedAuthors) {
        const verified = tweet.author?.verified === true || tweet.author?.isBlueVerified === true;
        if (!verified) return false;
    }

    if (f.fromDate || f.toDate) {
        const created = tweet.createdAt ? toEpoch(tweet.createdAt) : null;
        if (created === null) return false;
        const from = toEpoch(f.fromDate);
        const to = toEpoch(f.toDate);
        if (from !== null && created < from) return false;
        if (to !== null && created > to) return false;
    }

    const text = (tweet.text ?? '').toLowerCase();
    if (f.mustContainText && !text.includes(f.mustContainText.toLowerCase())) return false;
    if (f.mustNotContainText && text.includes(f.mustNotContainText.toLowerCase())) return false;

    if (f.hasMedia && tweet.media.length === 0) return false;
    if (f.hasLinks && tweet.urls.length === 0) return false;

    return true;
}
