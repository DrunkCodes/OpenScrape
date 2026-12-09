import type { NormalizedInput, RunContext } from '../types.js';
import { mapListingPosts } from '../parsers/post.js';
import { paginateListing } from '../utils/pagination.js';
import type { RedditClient } from '../utils/redditClient.js';

export async function runSubredditPosts(
    input: NormalizedInput,
    client: RedditClient,
    ctx: RunContext,
): Promise<void> {
    const subreddits = input.subreddits;
    if (!subreddits.length) {
        ctx.log.warning('Subreddit Posts enabled but no subreddits — skipping');
        return;
    }

    const sort = input.postSort;
    const time = input.postTime;
    const target = input.postsPerSubreddit;
    let total = 0;

    for (const subreddit of subreddits) {
        ctx.log.info(`Subreddit Posts: r/${subreddit} (${sort}, target ${target})`);

        const pushed = await paginateListing(
            async (after, limit) => {
                const path = `/r/${subreddit}/${sort}`;
                const payload = await client.getListing(path, {
                    limit,
                    after,
                    t: ['top', 'controversial'].includes(sort) ? time : undefined,
                });
                const mapped = mapListingPosts(payload.data, 'subreddit_posts', {
                    includeNsfw: input.includeNsfw,
                    includeRaw: input.includeRaw,
                    startPosition: 1,
                });
                return { items: mapped, after: payload.data.after ?? null };
            },
            { targetCount: target, pageSize: 100 },
            async (items) => {
                for (const post of items) await ctx.pushData(post);
            },
        );

        total += pushed;
        ctx.log.info(`r/${subreddit}: pushed ${pushed} post(s)`);
    }

    ctx.log.info(`Subreddit Posts total: ${total} record(s)`);
}
