import type { NormalizedInput, RunContext } from '../types.js';
import { mapListingPosts } from '../parsers/post.js';
import { parseCommentListing } from '../parsers/comment.js';
import { parseUser } from '../parsers/user.js';
import { paginateListing } from '../utils/pagination.js';
import type { RedditClient } from '../utils/redditClient.js';

export async function runUserProfile(
    input: NormalizedInput,
    client: RedditClient,
    ctx: RunContext,
): Promise<void> {
    const usernames = input.usernames ?? [];
    if (!usernames.length) {
        ctx.log.warning('User Profile enabled but no usernames — skipping');
        return;
    }

    const mode = input.userContent ?? 'all';
    const sort = input.userSort ?? 'new';
    const target = input.itemsPerUser ?? input.maxItems ?? 25;
    let total = 0;

    for (const username of usernames) {
        ctx.log.info(`User Profile: u/${username} (mode=${mode})`);

        if (mode === 'about' || mode === 'all') {
            const aboutPayload = await client.getJson<{ data: Record<string, unknown> }>(`/user/${username}/about`);
            const user = parseUser(aboutPayload.data, 'user_profile', { includeRaw: input.includeRaw });
            await ctx.pushData(user);
            total += 1;
        }

        if (mode === 'posts' || mode === 'all') {
            total += await paginateListing(
                async (after, limit) => {
                    const payload = await client.getListing(`/user/${username}/submitted`, { sort, limit, after });
                    const mapped = mapListingPosts(payload.data, 'user_profile', {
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
        }

        if (mode === 'comments' || mode === 'all') {
            total += await paginateListing(
                async (after, limit) => {
                    const payload = await client.getListing(`/user/${username}/comments`, { sort, limit, after });
                    const parsed = parseCommentListing(payload.data, 'comment', { includeRaw: input.includeRaw });
                    return { items: parsed.flat, after: payload.data.after ?? null };
                },
                { targetCount: target, pageSize: 100 },
                async (items) => {
                    for (const comment of items) await ctx.pushData(comment);
                },
            );
        }
    }

    ctx.log.info(`User Profile total: ${total} record(s)`);
}
