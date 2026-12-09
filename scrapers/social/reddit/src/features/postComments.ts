import type { NormalizedInput, RunContext } from '../types.js';
import { parseCommentListing } from '../parsers/comment.js';
import { mapListingPosts } from '../parsers/post.js';
import { parsePostId } from '../utils/fields.js';
import type { RedditClient } from '../utils/redditClient.js';

async function fetchMoreComments(
    client: RedditClient,
    moreIds: string[],
    linkId: string,
    maxDepth: number,
    includeRaw: boolean,
): Promise<ReturnType<typeof parseCommentListing>> {
    const flat: ReturnType<typeof parseCommentListing>['flat'] = [];
    const nested: ReturnType<typeof parseCommentListing>['nested'] = [];
    const pending = [...moreIds];

    while (pending.length) {
        const batch = pending.splice(0, 100);
        const payload = await client.getJson<{ json?: { data?: { things?: Array<{ kind: string; data: Record<string, unknown> }> } } }>(
            '/api/morechildren',
            {
                api_type: 'json',
                link_id: linkId,
                children: batch.join(','),
                limit_children: false,
                max_depth: maxDepth,
            },
        );

        const things = payload.json?.data?.things ?? [];
        for (const thing of things) {
            if (thing.kind === 'more') {
                const ids = thing.data?.children;
                if (Array.isArray(ids)) pending.push(...ids.map(String));
                continue;
            }
            if (thing.kind !== 't1') continue;
            const parsed = parseCommentListing(
                { children: [{ kind: 't1', data: thing.data }] },
                'comment',
                { depth: 0, includeRaw },
            );
            flat.push(...parsed.flat);
            nested.push(...parsed.nested);
        }
    }

    return { flat, nested, moreIds: [] };
}

export async function runPostComments(
    input: NormalizedInput,
    client: RedditClient,
    ctx: RunContext,
): Promise<void> {
    const urls = input.postUrls ?? [];
    const postIds = urls.map(parsePostId).filter(Boolean) as string[];
    if (!postIds.length) {
        ctx.log.warning('Post & Comments enabled but no valid post URLs/IDs — skipping');
        return;
    }

    const sort = input.commentSort ?? 'confidence';
    const maxComments = input.maxCommentsPerPost ?? 100;
    const maxDepth = input.maxCommentDepth ?? 10;
    const expandMore = input.expandMoreComments !== false;
    const treeFormat = input.commentTreeFormat ?? 'flat';
    let total = 0;

    for (const postId of postIds) {
        ctx.log.info(`Post & Comments: ${postId} (sort=${sort}, max ${maxComments})`);

        const payload = await client.getJson<Array<{ data: { children?: Array<{ kind: string; data: Record<string, unknown> }> } }>>(
            `/comments/${postId}`,
            {
                sort,
                depth: maxDepth,
                limit: Math.min(maxComments, 500),
            },
        );

        const postListing = payload[0]?.data;
        const commentListing = payload[1]?.data;

        const posts = mapListingPosts(postListing ?? {}, 'post_comments', {
            includeNsfw: input.includeNsfw,
            includeRaw: input.includeRaw,
        });

        for (const post of posts) {
            await ctx.pushData(post);
            total += 1;
        }

        let parsed = parseCommentListing(commentListing ?? {}, 'comment', {
            depth: 0,
            includeRaw: input.includeRaw,
        });

        if (expandMore && parsed.moreIds.length) {
            const linkId = posts[0]?.fullname ?? `t3_${postId}`;
            const expanded = await fetchMoreComments(client, parsed.moreIds, linkId, maxDepth, input.includeRaw);
            parsed = {
                flat: [...parsed.flat, ...expanded.flat],
                nested: [...parsed.nested, ...expanded.nested],
                moreIds: [],
            };
        }

        const comments = parsed.flat.slice(0, maxComments);
        if (treeFormat === 'nested' && parsed.nested.length) {
            for (const nested of parsed.nested.slice(0, maxComments)) {
                await ctx.pushData({ ...nested, featureType: 'comment' });
                total += 1;
            }
        } else {
            for (const comment of comments) {
                await ctx.pushData(comment);
                total += 1;
            }
        }

        ctx.log.info(`Post ${postId}: pushed ${posts.length} post row(s) and ${comments.length} comment(s)`);
    }

    ctx.log.info(`Post & Comments total: ${total} record(s)`);
}
