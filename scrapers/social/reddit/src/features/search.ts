import type { DatasetRecord, NormalizedInput, RunContext } from '../types.js';
import { mapListingPosts } from '../parsers/post.js';
import { mapSearchSubreddits } from '../parsers/subreddit.js';
import { mapSearchUsers } from '../parsers/user.js';
import { paginateListing } from '../utils/pagination.js';
import type { RedditClient } from '../utils/redditClient.js';

export async function runSearch(input: NormalizedInput, client: RedditClient, ctx: RunContext): Promise<void> {
    const queries = input.searchQueries ?? [];
    if (!queries.length) {
        ctx.log.warning('Search enabled but no queries — skipping');
        return;
    }

    const subreddits = input.searchSubreddits ?? [];
    const sort = input.searchSort ?? 'relevance';
    const time = input.searchTime ?? 'all';
    const type = input.searchType ?? 'link';
    const target = input.resultsPerQuery ?? input.maxItems ?? 25;
    let total = 0;

    for (const query of queries) {
        const scopes = subreddits.length ? subreddits : [''];
        for (const subreddit of scopes) {
            const label = subreddit ? `r/${subreddit}` : 'site-wide';
            ctx.log.info(`Search: "${query}" on ${label} (type=${type}, target ${target})`);

            const pushed = await paginateListing<DatasetRecord>(
                async (after, limit) => {
                    const path = subreddit ? `/r/${subreddit}/search` : '/search';
                    const payload = await client.getListing(path, {
                        q: query,
                        restrict_sr: subreddit ? 1 : 0,
                        sort,
                        t: time,
                        type,
                        limit,
                        after,
                    });

                    if (type === 'sr') {
                        return {
                            items: mapSearchSubreddits(payload.data, 'search', {
                                includeRaw: input.includeRaw,
                                searchQuery: query,
                            }),
                            after: payload.data.after ?? null,
                        };
                    }

                    if (type === 'user') {
                        return {
                            items: mapSearchUsers(payload.data, 'search', {
                                includeRaw: input.includeRaw,
                                searchQuery: query,
                            }),
                            after: payload.data.after ?? null,
                        };
                    }

                    return {
                        items: mapListingPosts(payload.data, 'search', {
                            includeNsfw: input.includeNsfw,
                            includeRaw: input.includeRaw,
                            searchQuery: query,
                            startPosition: 1,
                        }),
                        after: payload.data.after ?? null,
                    };
                },
                { targetCount: target, pageSize: 100 },
                async (items) => {
                    for (const record of items) await ctx.pushData(record);
                },
            );

            total += pushed;
            ctx.log.info(`Search "${query}" (${label}): pushed ${pushed} record(s)`);
        }
    }

    ctx.log.info(`Search total: ${total} record(s)`);
}
