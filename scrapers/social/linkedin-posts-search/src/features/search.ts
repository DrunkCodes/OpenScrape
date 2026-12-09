import type { NormalizedInput, PostRecord, RunContext } from '../types.js';
import type { LinkedInClient } from '../utils/linkedinClient.js';
import type { SerpClient } from '../utils/serp.js';
import type { PostDatePosted } from '../types.js';
import { parsePublicPost } from '../parsers/post.js';
import { normalizePostUrl } from '../discovery/extract.js';
import { LogMessages } from '../utils/actorLog.js';

function postMatchesDateWindow(record: PostRecord, window: PostDatePosted): boolean {
    if (window === 'any' || !record.createdAtISO) return true;
    const created = new Date(record.createdAtISO).getTime();
    if (Number.isNaN(created)) return true;
    const dayMs = 86_400_000;
    const maxAge =
        window === 'day' ? dayMs : window === 'week' ? 7 * dayMs : 30 * dayMs;
    return created >= Date.now() - maxAge;
}

/**
 * Keyword discovery + hydration for LinkedIn posts.
 */
export async function runPostSearch(
    input: NormalizedInput,
    client: LinkedInClient,
    serp: SerpClient,
    ctx: RunContext,
): Promise<void> {
    if (!input.postKeywords.length) {
        ctx.log.warning(LogMessages.searchNoKeywords);
        return;
    }

    let total = 0;

    for (const query of input.postKeywords) {
        if (total >= input.maxItems) break;
        ctx.log.info(LogMessages.searchStart(query, input.postLocation || undefined));
        const discoverLimit = Math.min(input.postsPerQuery, input.maxItems - total);
        let discovered = 0;
        let pushedForQuery = 0;

        const result = await serp.discoverDetailed(query, 'posts', discoverLimit, {
            postsFilters: {
                location: input.postLocation,
                author: input.postAuthor,
                company: input.postCompany,
                topic: input.postTopic,
                datePosted: input.postDatePosted,
                sort: input.postSort,
            },
            onUrl: async (url) => {
                if (total >= input.maxItems || pushedForQuery >= discoverLimit) return false;
                discovered += 1;

                const permalink = normalizePostUrl(url) ?? url.split('?')[0];
                try {
                    const html = await client.fetchPublicHtml(permalink);
                    const record = parsePublicPost(html, permalink, {
                        includeRaw: input.includeRaw,
                        includeComments: input.includeComments,
                        searchQuery: query,
                    });
                    if (
                        record
                        && postMatchesDateWindow(record, input.postDatePosted)
                    ) {
                        await ctx.pushData(record);
                        pushedForQuery += 1;
                        total += 1;
                    }
                } catch {
                    ctx.log.warning(LogMessages.postFailed(permalink));
                }

                if (total >= input.maxItems || pushedForQuery >= discoverLimit) return false;
                return true;
            },
        });

        const count = result.count || discovered;
        ctx.log.info(LogMessages.searchSaved(query, pushedForQuery, count));
    }

    ctx.log.info(LogMessages.searchTotal(total));
}