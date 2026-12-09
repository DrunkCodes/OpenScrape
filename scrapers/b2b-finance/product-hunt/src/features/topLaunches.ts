/**
 * Top Launches mode — collect the launches currently featured on the platform.
 */

import type { NormalizedInput, RunContext } from '../types.js';
import type { PhClient } from '../utils/phClient.js';
import { parseFeed } from '../utils/feedParser.js';
import type { RunState } from '../utils/runState.js';
import { enrichAndPushBatch, type LaunchCandidate } from '../utils/launchCollector.js';

export async function runTopLaunches(
    input: NormalizedInput,
    client: PhClient,
    ctx: RunContext,
    state: RunState,
): Promise<number> {
    const target = Math.min(input.topLaunchesMaxResults, state.maxItemsLimit - (await state.getTotalPushed()));
    if (target <= 0) return 0;

    ctx.log.info(`Top Launches: collecting up to ${target} launches`);

    let candidates: LaunchCandidate[] = [];
    try {
        const xml = await client.fetchText('https://www.producthunt.com/feed', {
            referer: 'https://www.producthunt.com/',
        });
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
        ctx.log.info(`Top Launches: ${candidates.length} launches discovered`);
    } catch {
        ctx.log.error('Top Launches could not be collected. Try again shortly.');
        return 0;
    }

    const batch = candidates.slice(0, target);
    await enrichAndPushBatch(input, client, ctx, state, batch, 'top_launch');
    return batch.length;
}
