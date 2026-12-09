import type { NormalizedInput, RunContext, TrendingSubredditRecord } from '../types.js';
import { mapListingPosts } from '../parsers/post.js';
import type { RedditClient } from '../utils/redditClient.js';
import { paginateListing } from '../utils/pagination.js';

export async function runTrending(input: NormalizedInput, client: RedditClient, ctx: RunContext): Promise<void> {
    const source = input.trendingSource ?? 'popular';
    const sort = input.trendingSort ?? 'hot';
    const target = input.trendingLimit ?? input.maxItems ?? 50;
    let total = 0;

    if (source === 'trending_subreddits') {
        ctx.log.info('Trending: trending subreddits list');
        const payload = await client.getJson<{ subreddit_names?: string[] }>('/api/trending_subreddits');
        const names = payload.subreddit_names ?? [];

        for (const name of names.slice(0, target)) {
            try {
                const about = await client.getJson<{ data: Record<string, unknown> }>(`/r/${name}/about`);
                const data = about.data;
                const record: TrendingSubredditRecord = {
                    featureType: 'trending',
                    name,
                    displayName: String(data.display_name ?? name),
                    subscribers: typeof data.subscribers === 'number' ? data.subscribers : null,
                    activeUserCount:
                        typeof data.active_user_count === 'number'
                            ? data.active_user_count
                            : typeof data.accounts_active === 'number'
                              ? data.accounts_active
                              : null,
                    scrapedAt: new Date().toISOString(),
                };
                await ctx.pushData(record);
                total += 1;
            } catch {
                ctx.log.warning(`Could not fetch about for trending subreddit r/${name}`);
            }
        }
    } else {
        const listing = source === 'all' ? 'all' : 'popular';
        ctx.log.info(`Trending: r/${listing}/${sort}, target ${target}`);

        const pushed = await paginateListing(
            async (after, limit) => {
                const payload = await client.getListing(`/r/${listing}/${sort}`, { limit, after });
                const mapped = mapListingPosts(payload.data, 'trending', {
                    includeNsfw: input.includeNsfw,
                    includeRaw: input.includeRaw,
                });
                return { items: mapped, after: payload.data.after ?? null };
            },
            { targetCount: target, pageSize: 100 },
            async (items) => {
                for (const post of items) await ctx.pushData(post);
            },
        );

        total += pushed;
    }

    ctx.log.info(`Trending total: ${total} record(s)`);
}
