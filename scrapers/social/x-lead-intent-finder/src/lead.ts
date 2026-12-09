/**
 * Candidate tweet → scored LeadRecord (or null when it fails intent/topic/relevance gates).
 */

import { DEFAULTS } from './config/constants.js';
import { EMPTY_DETECTION, type IntentEngine } from './intent/engine.js';
import { buildSnippet, containsAny, matchKeywords } from './matching.js';
import { scoreLead } from './scoring.js';
import type {
    CanonicalTweet,
    DiscoveryMode,
    EngagementCounts,
    LeadRecord,
    LeadType,
    MatchedIn,
    NormalizedInput,
} from './types.js';

export interface LeadEvalDeps {
    input: NormalizedInput;
    engine: IntentEngine;
}

export interface EvalContext {
    discoveryMode: DiscoveryMode;
    /** When set, forces the lead type (replies/quotes sources); otherwise it is derived. */
    leadType?: LeadType;
    sourceQuery: string | null;
}

function engagementSum(tweet: CanonicalTweet): number {
    return (
        (tweet.likeCount ?? 0) +
        (tweet.retweetCount ?? 0) +
        (tweet.replyCount ?? 0) +
        (tweet.quoteCount ?? 0) +
        (tweet.viewCount ?? 0)
    );
}

function engagementCounts(tweet: CanonicalTweet): EngagementCounts {
    return {
        likes: tweet.likeCount,
        retweets: tweet.retweetCount,
        replies: tweet.replyCount,
        quotes: tweet.quoteCount,
        bookmarks: tweet.bookmarkCount,
        views: tweet.viewCount,
    };
}

function mergeUnique(a: string[], b: string[]): string[] {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const v of [...a, ...b]) {
        const key = v.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(v);
    }
    return out;
}

/** Cheap structural filters applied before the (more expensive) intent/topic analysis. */
export function passesPreFilters(tweet: CanonicalTweet, input: NormalizedInput): boolean {
    if (input.excludeRetweets && tweet.isRetweet) return false;
    if (input.excludeReplies && tweet.isReply) return false;
    if (input.language && tweet.lang) {
        const lang = tweet.lang.toLowerCase();
        const want = input.language.toLowerCase();
        if (lang !== want && !lang.startsWith(`${want}-`)) return false;
    }
    if (!input.includeSensitive && tweet.possiblySensitive === true) return false;
    if (input.minLikes > 0 && (tweet.likeCount ?? 0) < input.minLikes) return false;
    if (input.minEngagement > 0 && engagementSum(tweet) < input.minEngagement) return false;
    if (input.searchStartDate && tweet.createdAt) {
        const created = Date.parse(tweet.createdAt);
        const start = Date.parse(input.searchStartDate);
        if (!Number.isNaN(created) && !Number.isNaN(start) && created < start) return false;
    }
    if (input.searchEndDate && tweet.createdAt) {
        const created = Date.parse(tweet.createdAt);
        const end = Date.parse(input.searchEndDate);
        if (!Number.isNaN(created) && !Number.isNaN(end) && created > end) return false;
    }
    return true;
}

export function evaluateTweetLead(
    tweet: CanonicalTweet,
    ctx: EvalContext,
    deps: LeadEvalDeps,
): LeadRecord | null {
    const { input, engine } = deps;
    if (!tweet.id) return null;

    const text = tweet.text ?? '';
    const bio = input.matchInBio ? tweet.author?.bio ?? '' : '';
    const combined = bio ? `${text}\n\n${bio}` : text;

    if (containsAny(combined, input.ignoreKeywords)) return null;

    const intentCombined = engine.detect(combined);
    if (!intentCombined.matched) return null;

    const topicTweet = matchKeywords(text, input.topicKeywords);
    const topicBio = matchKeywords(bio, input.topicKeywords);
    const matchedTopicKeywords = mergeUnique(topicTweet, topicBio);

    if (input.requireTopicMatch && input.topicKeywords.length && matchedTopicKeywords.length === 0) {
        return null;
    }

    const intentTweet = engine.detect(text);
    const intentBio = bio ? engine.detect(bio) : EMPTY_DETECTION;
    const tweetHasMatch = intentTweet.matched || topicTweet.length > 0;
    const bioHasMatch = intentBio.matched || topicBio.length > 0;
    const matchedIn: MatchedIn = tweetHasMatch && bioHasMatch ? 'tweet+bio' : bioHasMatch ? 'bio' : 'tweet';

    const snippetSource = intentTweet.matched ? text : intentBio.matched ? bio : text;
    const snippetIndex = intentTweet.matched
        ? intentTweet.firstIndex
        : intentBio.matched
          ? intentBio.firstIndex
          : 0;
    const matchedSnippet = buildSnippet(snippetSource, snippetIndex, DEFAULTS.snippetRadius);

    const { relevanceScore, breakdown } = scoreLead({
        intent: intentCombined,
        topicHits: matchedTopicKeywords.length,
        createdAt: tweet.createdAt,
        engagementTotal: engagementSum(tweet),
        followersCount: tweet.author?.followersCount,
        useAuthorInfluence: input.useAuthorInfluence,
    });

    if (relevanceScore < input.minRelevance) return null;

    const leadType: LeadType =
        ctx.leadType ?? (tweet.isQuote ? 'quote' : tweet.isReply ? 'reply' : 'tweet');

    const lead: LeadRecord = {
        featureType: 'lead',
        leadType,
        discoveryMode: ctx.discoveryMode,
        tweetId: tweet.id,
        tweetUrl: tweet.url,
        text: tweet.text,
        lang: tweet.lang,
        createdAt: tweet.createdAt,
        authorUsername: tweet.authorUsername,
        authorName: tweet.author?.displayName ?? null,
        engagement: engagementCounts(tweet),
        matchedIntentCategory: intentCombined.primaryCategory,
        matchedIntentCategories: intentCombined.categories,
        matchedIntentPhrases: intentCombined.phrases,
        matchedTopicKeywords,
        matchedSnippet,
        matchedIn,
        relevanceScore,
        scoreBreakdown: breakdown,
        sourceQuery: ctx.sourceQuery,
        scrapedAt: new Date().toISOString(),
    };

    if (input.includeRaw && tweet.raw !== undefined) lead.raw = tweet.raw;
    return lead;
}
