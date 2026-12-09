import type { NormalizedInput, RunContext } from '../types.js';
import { parseCommentListing } from '../parsers/comment.js';
import { mapListingPosts } from '../parsers/post.js';
import { isNewerFullname, keywordMatches } from '../utils/fields.js';
import type { RedditClient } from '../utils/redditClient.js';

export async function runCommentMonitor(
    input: NormalizedInput,
    client: RedditClient,
    ctx: RunContext,
): Promise<void> {
    const subreddits = input.monitorSubreddits ?? [];
    const keywords = input.monitorKeywords ?? [];
    if (!subreddits.length || !keywords.length) {
        ctx.log.warning('Comment Monitor enabled but subreddits/keywords missing — skipping');
        return;
    }

    const stream = input.monitorStream ?? 'comments';
    const lookback = input.monitorLookback ?? 200;
    const sinceId = input.sinceId?.trim() ?? '';
    let total = 0;

    for (const subreddit of subreddits) {
        ctx.log.info(`Comment Monitor: r/${subreddit} (${stream}, lookback ${lookback})`);

        if (stream === 'comments' || stream === 'both') {
            const payload = await client.getListing(`/r/${subreddit}/comments`, { limit: Math.min(lookback, 100) });
            const parsed = parseCommentListing(payload.data, 'comment_monitor', { includeRaw: input.includeRaw });

            for (const comment of parsed.flat) {
                if (sinceId && !isNewerFullname(comment.fullname, sinceId)) continue;
                const matchedKeyword = keywordMatches(`${comment.body ?? ''}`, keywords);
                if (!matchedKeyword) continue;
                await ctx.pushData({ ...comment, featureType: 'comment_monitor', matchedKeyword });
                total += 1;
            }
        }

        if (stream === 'posts' || stream === 'both') {
            const payload = await client.getListing(`/r/${subreddit}/new`, { limit: Math.min(lookback, 100) });
            const posts = mapListingPosts(payload.data, 'comment_monitor', {
                includeNsfw: input.includeNsfw,
                includeRaw: input.includeRaw,
            });

            for (const post of posts) {
                if (sinceId && !isNewerFullname(post.fullname, sinceId)) continue;
                const matchedKeyword = keywordMatches(`${post.title ?? ''} ${post.selftext ?? ''}`, keywords);
                if (!matchedKeyword) continue;
                await ctx.pushData({ ...post, featureType: 'comment_monitor', matchedKeyword });
                total += 1;
            }
        }
    }

    ctx.log.info(`Comment Monitor total: ${total} matched record(s)`);
}
