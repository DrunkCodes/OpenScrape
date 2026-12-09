/**
 * Category Browse mode — collect recent launches in each Product Hunt category.
 */

import type { NormalizedInput, RunContext } from '../types.js';
import type { PhClient } from '../utils/phClient.js';
import { parseFeed } from '../utils/feedParser.js';
import type { RunState } from '../utils/runState.js';
import { enrichAndPushBatch, type LaunchCandidate } from '../utils/launchCollector.js';
import { mapWithConcurrency, MODE_CONCURRENCY } from '../utils/concurrency.js';

function categorySlug(category: string): string {
    return category
        .toLowerCase()
        .replace(/&/g, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
}

async function collectForCategory(
    input: NormalizedInput,
    client: PhClient,
    ctx: RunContext,
    state: RunState,
    category: string,
): Promise<void> {
    const target = Math.min(input.categoryMaxResults, state.maxItemsLimit - (await state.getTotalPushed()));
    if (target <= 0) return;

    let candidates: LaunchCandidate[] = [];
    try {
        const xml = await client.fetchText(
            `https://www.producthunt.com/feed?category=${encodeURIComponent(categorySlug(category))}`,
            { referer: 'https://www.producthunt.com/' },
        );
        const entries = parseFeed(xml);
        candidates = entries.map((entry) => ({
            postId: entry.postId,
            productName: entry.productName,
            tagline: entry.tagline,
            productUrl: entry.productUrl,
            outboundLinkUrl: entry.outboundLinkUrl,
            authorName: entry.authorName,
            publishedAt: entry.publishedAt,
        }));
    } catch {
        ctx.log.error(`Category "${category}" could not be collected. Try again shortly.`);
        return;
    }

    ctx.log.info(`Category "${category}": ${candidates.length} launches discovered`);
    const batch = candidates.slice(0, target);
    await enrichAndPushBatch(input, client, ctx, state, batch, 'category', { searchCategory: category });
}

export async function runCategoryBrowse(
    input: NormalizedInput,
    client: PhClient,
    ctx: RunContext,
    state: RunState,
): Promise<void> {
    const categories = input.categories;
    ctx.log.info(`Category Browse: ${categories.length} category(ies), up to ${MODE_CONCURRENCY} in parallel`);

    await mapWithConcurrency(categories, MODE_CONCURRENCY, async (category, index) => {
        if (!(await state.canContinue())) return;
        if (index > 0) await new Promise((resolve) => setTimeout(resolve, 150 * index));
        await collectForCategory(input, client, ctx, state, category);
    });
}
