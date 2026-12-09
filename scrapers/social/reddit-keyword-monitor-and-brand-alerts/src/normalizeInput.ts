import type { ActorInput, NormalizedInput } from './types.js';
import { normalizeKeywords, normalizeSubreddits, normalizeUsernames } from './utils/fields.js';

export function normalizeInput(input: ActorInput): NormalizedInput {
    const keywords = normalizeKeywords(input.keywords);
    const watchScope = input.watchScope ?? 'specific_subreddits';
    let subreddits = normalizeSubreddits(input.subreddits);

    if (watchScope === 'all_reddit') {
        subreddits = ['all'];
    }

    const lookback = Math.min(1000, Math.max(1, input.lookback ?? 100));

    return {
        keywords,
        watchScope,
        subreddits,
        stream: input.stream ?? 'both',
        runMode: input.runMode ?? 'once',
        matchMode: input.matchMode ?? 'substring',
        caseSensitive: input.caseSensitive ?? false,
        ignoreKeywords: normalizeKeywords(input.ignoreKeywords),
        titleOnly: input.titleOnly ?? false,
        minUpvotes: Math.max(0, input.minUpvotes ?? 0),
        includeNsfw: input.includeNsfw ?? false,
        authorAllowlist: normalizeUsernames(input.authorAllowlist),
        authorDenylist: normalizeUsernames(input.authorDenylist),
        lookback,
        sinceId: input.sinceId?.trim() ?? '',
        maxMatches: Math.max(0, input.maxMatches ?? 0),
        webhookUrl: input.webhookUrl?.trim() ?? '',
        webhookFormat: input.webhookFormat ?? 'json',
        includeRaw: input.includeRaw ?? false,
        redditClientId: input.redditClientId?.trim() || undefined,
        redditClientSecret: input.redditClientSecret?.trim() || undefined,
    };
}

export function validateInput(input: NormalizedInput): string | null {
    if (!input.keywords.length) {
        return 'keywords is required — add at least one keyword or brand to watch.';
    }

    if (input.watchScope === 'specific_subreddits' && !input.subreddits.length) {
        return 'Add at least one subreddit, or set watch scope to "All of Reddit".';
    }

    return null;
}
