import type { NormalizedInput, PostRecord, RunContext } from '../types.js';
import type { IntentEngine } from '../intent/engine.js';
import type { CursorStore } from '../cursor.js';
import type { LeadSink } from '../leadSink.js';
import { evaluatePostLead, type LeadDeps } from '../lead.js';
import { mapListingPosts } from '../parsers/post.js';
import { paginateListing } from '../utils/pagination.js';
import type { RedditClient } from '../utils/redditClient.js';

export interface LeadFeatureDeps {
    engine: IntentEngine;
    cursor: CursorStore;
    sink: LeadSink;
}

function searchScopes(input: NormalizedInput): string[] {
    const subs = input.subreddits.filter((s) => s.toLowerCase() !== 'all');
    return subs.length ? subs : [''];
}

export async function runLeadSearch(
    input: NormalizedInput,
    client: RedditClient,
    ctx: RunContext,
    deps: LeadFeatureDeps,
): Promise<number> {
    if (input.stream === 'comments') {
        ctx.log.warning('Search mode yields posts only — set stream to "posts" or "both", or use scan mode for comments.');
        return 0;
    }
    if (!input.searchQueries.length) {
        ctx.log.warning('Search mode enabled but no searchQueries — skipping search.');
        return 0;
    }

    const leadDeps: LeadDeps = { engine: deps.engine, input };
    const scopes = searchScopes(input);
    let found = 0;

    for (const query of input.searchQueries) {
        for (const scope of scopes) {
            if (deps.sink.reachedLimit) return found;
            const label = scope ? `r/${scope}` : 'site-wide';
            const key = `search:${query.toLowerCase()}:${scope || 'all'}`;
            ctx.log.info(`Search: "${query}" on ${label} (sort=${input.searchSort}, time=${input.searchTime})`);

            await paginateListing<PostRecord>(
                async (after, limit) => {
                    if (deps.sink.reachedLimit) return { items: [], after: null };
                    const path = scope ? `/r/${scope}/search` : '/search';
                    const payload = await client.getListing(path, {
                        q: query,
                        restrict_sr: scope ? 1 : 0,
                        sort: input.searchSort,
                        t: input.searchTime,
                        type: 'link',
                        limit,
                        after,
                    });
                    return {
                        items: mapListingPosts(payload.data, 'post', { includeNsfw: true, includeRaw: input.includeRaw }),
                        after: payload.data.after ?? null,
                    };
                },
                { targetCount: input.resultsPerQuery, pageSize: 100 },
                async (posts) => {
                    for (const post of posts) {
                        if (deps.sink.reachedLimit) return;
                        deps.cursor.observe(key, post.fullname);
                        if (!deps.cursor.isNew(key, post.fullname)) continue;
                        const lead = evaluatePostLead(post, leadDeps, 'search', query);
                        if (lead && (await deps.sink.accept(lead))) found += 1;
                    }
                },
            );
        }
    }

    ctx.log.info(`Search mode found ${found} lead(s).`);
    return found;
}
