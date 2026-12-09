import type { CommentRecord, LeadRecord, NormalizedInput, PostRecord } from './types.js';
import type { IntentEngine } from './intent/engine.js';
import { buildSnippet, containsAny, matchKeywords } from './matching.js';
import { scoreLead } from './scoring.js';

export interface LeadDeps {
    engine: IntentEngine;
    input: NormalizedInput;
}

function authorBlocked(author: string | null, input: NormalizedInput): boolean {
    if (!author) return true;
    const lower = author.toLowerCase();
    if (input.authorDenylist.some((name) => name.toLowerCase() === lower)) return true;
    if (input.authorAllowlist.length && !input.authorAllowlist.some((name) => name.toLowerCase() === lower)) {
        return true;
    }
    return author === '[deleted]';
}

function finalize(
    lead: Omit<LeadRecord, 'relevanceScore' | 'scoreBreakdown'>,
    deps: LeadDeps,
    intent: ReturnType<IntentEngine['detect']>,
    topicHits: number,
): LeadRecord | null {
    const { relevanceScore, breakdown } = scoreLead({
        intent,
        topicHits,
        createdUtc: lead.createdUtc,
        postScore: lead.score,
    });
    if (relevanceScore < deps.input.minRelevance) return null;
    return { ...lead, relevanceScore, scoreBreakdown: breakdown };
}

export function evaluatePostLead(
    post: PostRecord,
    deps: LeadDeps,
    discoveryMode: 'search' | 'scan',
    searchQuery?: string,
): LeadRecord | null {
    const { input, engine } = deps;

    if (authorBlocked(post.author, input)) return null;
    if (!input.includeNsfw && post.nsfw) return null;
    if (input.excludeLockedOrRemoved && (post.locked || post.removedByCategory)) return null;
    if (typeof post.score === 'number' && post.score < input.minScore) return null;

    const title = post.title ?? '';
    const body = post.selftext ?? '';
    const combined = [title, body].filter(Boolean).join('\n\n');

    if (containsAny(combined, input.ignoreKeywords)) return null;

    const intent = engine.detect(combined);
    if (!intent.matched) return null;

    const matchedTopicKeywords = matchKeywords(combined, input.topicKeywords);
    if (input.requireTopicMatch && input.topicKeywords.length && matchedTopicKeywords.length === 0) return null;

    const inTitle = containsAny(title, intent.phrases);
    const inBody = containsAny(body, intent.phrases);
    const matchedIn = inTitle && inBody ? 'title+body' : inTitle ? 'title' : 'body';

    return finalize(
        {
            featureType: 'lead',
            leadType: 'post',
            discoveryMode,
            id: post.id,
            fullname: post.fullname,
            subreddit: post.subreddit,
            author: post.author,
            authorFullname: post.authorFullname,
            title: post.title,
            body: post.selftext,
            url: post.url,
            permalink: post.permalink,
            postUrl: post.permalink ?? post.url,
            score: post.score,
            numComments: post.numComments,
            createdUtc: post.createdUtc,
            createdAtISO: post.createdAtISO,
            nsfw: post.nsfw,
            locked: post.locked,
            removed: post.removedByCategory ? true : false,
            matchedIntentCategory: intent.primaryCategory,
            matchedIntentCategories: intent.categories,
            matchedIntentPhrases: intent.phrases,
            matchedTopicKeywords,
            matchedSnippet: buildSnippet(combined, intent.firstIndex),
            matchedIn,
            authorProfile: undefined,
            searchQuery: searchQuery ?? null,
            scrapedAt: new Date().toISOString(),
            raw: input.includeRaw ? post.raw : undefined,
        },
        deps,
        intent,
        matchedTopicKeywords.length,
    );
}

export function evaluateCommentLead(
    comment: CommentRecord,
    deps: LeadDeps,
    discoveryMode: 'search' | 'scan',
): LeadRecord | null {
    const { input, engine } = deps;

    if (authorBlocked(comment.author, input)) return null;
    if (input.excludeLockedOrRemoved && comment.stickied) return null;
    if (typeof comment.score === 'number' && comment.score < input.minScore) return null;

    const body = comment.body ?? '';
    if (!body || body === '[removed]' || body === '[deleted]') return null;
    if (containsAny(body, input.ignoreKeywords)) return null;

    const intent = engine.detect(body);
    if (!intent.matched) return null;

    const matchedTopicKeywords = matchKeywords(body, input.topicKeywords);
    if (input.requireTopicMatch && input.topicKeywords.length && matchedTopicKeywords.length === 0) return null;

    return finalize(
        {
            featureType: 'lead',
            leadType: 'comment',
            discoveryMode,
            id: comment.id,
            fullname: comment.fullname,
            subreddit: comment.subreddit,
            author: comment.author,
            authorFullname: comment.authorFullname,
            title: null,
            body: comment.body,
            url: comment.permalink,
            permalink: comment.permalink,
            postUrl: comment.permalink,
            score: comment.score,
            numComments: null,
            createdUtc: comment.createdUtc,
            createdAtISO: comment.createdAtISO,
            nsfw: null,
            locked: null,
            removed: false,
            matchedIntentCategory: intent.primaryCategory,
            matchedIntentCategories: intent.categories,
            matchedIntentPhrases: intent.phrases,
            matchedTopicKeywords,
            matchedSnippet: buildSnippet(body, intent.firstIndex),
            matchedIn: 'body',
            authorProfile: undefined,
            searchQuery: null,
            scrapedAt: new Date().toISOString(),
            raw: input.includeRaw ? comment.raw : undefined,
        },
        deps,
        intent,
        matchedTopicKeywords.length,
    );
}
