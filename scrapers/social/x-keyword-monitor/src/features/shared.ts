/**
 * Shared helpers: unavailable rows, error mapping, post-fetch filters.
 */

import type {
    CanonicalTweet,
    NormalizedInput,
    RunContext,
    UnavailableReason,
} from '../types.js';
import { ApiClientError } from '../utils/retry.js';

export async function pushUnavailable(
    ctx: RunContext,
    inputRef: string,
    reason: UnavailableReason,
    message: string | null,
): Promise<void> {
    await ctx.pushData({
        featureType: 'unavailable',
        scrapedAt: new Date().toISOString(),
        sourceUrl: null,
        inputRef,
        status: 'unavailable',
        reason,
        message,
    });
}

export function unavailableReasonFromError(error: unknown): UnavailableReason {
    if (error instanceof ApiClientError) {
        if (error.code === 'auth_expired' || error.code === 'auth') return 'auth_expired';
        if (error.code === 'not_found') return 'not_found';
        if (error.code === 'private') return 'private';
        if (error.code === 'rate_limited') return 'rate_limited';
        if (error.code === 'invalid' || error.code === 'proxy') return 'invalid';
    }
    return 'invalid';
}

/**
 * Post-fetch filters. X search operators are best-effort, so language, minimum
 * likes, and retweet exclusion are ALWAYS re-validated here after fetch.
 */
export function passesSearchFilters(tweet: CanonicalTweet, input: NormalizedInput): boolean {
    if (input.language) {
        const lang = (tweet.lang ?? '').toLowerCase();
        const want = input.language.toLowerCase();
        if (lang && lang !== want && !lang.startsWith(`${want}-`)) return false;
    }
    if (input.minLikes > 0 && (tweet.likeCount ?? 0) < input.minLikes) return false;
    if (input.excludeRetweets && tweet.isRetweet) return false;
    return true;
}
