/**
 * Keyword Search mode — find launches matching the given keywords.
 * Matching happens during discovery; enrichment follows per launch.
 */

import type { NormalizedInput, RunContext } from '../types.js';
import type { PhClient } from '../utils/phClient.js';
import { parseFeed } from '../utils/feedParser.js';
import type { RunState } from '../utils/runState.js';
import { enrichAndPushBatch, matchesKeyword, type LaunchCandidate } from '../utils/launchCollector.js';
import { mapWithConcurrency, MODE_CONCURRENCY } from '../utils/concurrency.js';

async function collectForKeyword(
    input: NormalizedInput,
    client: PhClient,
    ctx: RunContext,
    state: RunState,
    keyword: string,
): Promise<number> {
    const target = Math.min(input.searchMaxResults, state.maxItemsLimit - (await state.getTotalPushed()));
    if (target <= 0) return 0;

    let candidates: LaunchCandidate[] = [];
    try {
        const xml = await client.fetchText(
            `https://www.producthunt.com/feed?search=${encodeURIComponent(keyword)}`,
            { referer: 'https://www.producthunt.com/' },
        );
        const entries = parseFeed(xml);
        candidates = entries
            .filter((entry) => {
                const candidate: LaunchCandidate = {
                    postId: entry.postId,
                    productName: entry.productName,
                    tagline: entry.tagline,
                    productUrl: entry.productUrl,
                    outboundLinkUrl: entry.outboundLinkUrl,
                    authorName: entry.authorName,
                    publishedAt: entry.publishedAt,
                };
                return matchesKeyword(candidate, [keyword]);
            })
            .map((entry) => ({
                postId: entry.postId,
                productName: entry.productName,
                tagline: entry.tagline,
                productUrl: entry.productUrl,
                outboundLinkUrl: entry.outboundLinkUrl,
                authorName: entry.authorName,
                publishedAt: entry.publishedAt,
            }));
    } catch {
        ctx.log.error(`Keyword search "${keyword}" could not be collected. Try again shortly.`);
        return 0;
    }

    ctx.log.info(`Keyword "${keyword}": ${candidates.length} matching launches`);
    const batch = candidates.slice(0, target);
    await enrichAndPushBatch(input, client, ctx, state, batch, 'keyword_search', { searchKeyword: keyword });
    return batch.length;
}

export async function runKeywordSearch(
    input: NormalizedInput,
    client: PhClient,
    ctx: RunContext,
    state: RunState,
): Promise<void> {
    const keywords = input.searchKeywords;
    ctx.log.info(`Keyword Search: ${keywords.length} keyword(s), up to ${MODE_CONCURRENCY} in parallel`);

    await mapWithConcurrency(keywords, MODE_CONCURRENCY, async (keyword, index) => {
        if (!(await state.canContinue())) return;
        // Small stagger avoids bursts when many keywords start together.
        if (index > 0) await new Promise((resolve) => setTimeout(resolve, 150 * index));
        await collectForKeyword(input, client, ctx, state, keyword);
    });
}
