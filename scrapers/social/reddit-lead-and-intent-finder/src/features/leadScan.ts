import type { CommentRecord, NormalizedInput, PostRecord, RunContext } from '../types.js';
import type { LeadFeatureDeps } from './leadSearch.js';
import { evaluateCommentLead, evaluatePostLead, type LeadDeps } from '../lead.js';
import { parseCommentListing } from '../parsers/comment.js';
import { mapListingPosts } from '../parsers/post.js';
import { paginateListing } from '../utils/pagination.js';
import type { RedditClient } from '../utils/redditClient.js';

export async function runLeadScan(
    input: NormalizedInput,
    client: RedditClient,
    ctx: RunContext,
    deps: LeadFeatureDeps,
): Promise<number> {
    if (!input.subreddits.length) {
        ctx.log.warning('Scan mode enabled but no subreddits — skipping scan.');
        return 0;
    }

    const leadDeps: LeadDeps = { engine: deps.engine, input };
    const scanPosts = input.stream === 'posts' || input.stream === 'both';
    const scanComments = input.stream === 'comments' || input.stream === 'both';
    let found = 0;

    for (const subreddit of input.subreddits) {
        if (deps.sink.reachedLimit) return found;
        ctx.log.info(`Scan: r/${subreddit} (stream=${input.stream}, lookback=${input.lookback})`);

        if (scanPosts) {
            const key = `scan:posts:${subreddit.toLowerCase()}`;
            await paginateListing<PostRecord>(
                async (after, limit) => {
                    if (deps.sink.reachedLimit) return { items: [], after: null };
                    const payload = await client.getListing(`/r/${subreddit}/new`, { limit, after });
                    return {
                        items: mapListingPosts(payload.data, 'post', { includeNsfw: true, includeRaw: input.includeRaw }),
                        after: payload.data.after ?? null,
                    };
                },
                { targetCount: input.lookback, pageSize: 100 },
                async (posts) => {
                    for (const post of posts) {
                        if (deps.sink.reachedLimit) return;
                        deps.cursor.observe(key, post.fullname);
                        if (!deps.cursor.isNew(key, post.fullname)) continue;
                        const lead = evaluatePostLead(post, leadDeps, 'scan');
                        if (lead && (await deps.sink.accept(lead))) found += 1;
                    }
                },
            );
        }

        if (scanComments) {
            const key = `scan:comments:${subreddit.toLowerCase()}`;
            await paginateListing<CommentRecord>(
                async (after, limit) => {
                    if (deps.sink.reachedLimit) return { items: [], after: null };
                    const payload = await client.getListing(`/r/${subreddit}/comments`, { limit, after });
                    const parsed = parseCommentListing(payload.data, 'comment', { includeRaw: input.includeRaw });
                    return { items: parsed.flat, after: payload.data.after ?? null };
                },
                { targetCount: input.lookback, pageSize: 100 },
                async (comments) => {
                    for (const comment of comments) {
                        if (deps.sink.reachedLimit) return;
                        deps.cursor.observe(key, comment.fullname);
                        if (!deps.cursor.isNew(key, comment.fullname)) continue;
                        const lead = evaluateCommentLead(comment, leadDeps, 'scan');
                        if (lead && (await deps.sink.accept(lead))) found += 1;
                    }
                },
            );
        }
    }

    ctx.log.info(`Scan mode found ${found} lead(s).`);
    return found;
}
