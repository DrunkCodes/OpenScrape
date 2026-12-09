import type { ActorInput, RunContext } from '../types.js';
import type { DepopClient } from '../utils/depopClient.js';
import { mapProductDetails } from '../utils/mapping.js';
import { parseDepopUrl } from '../utils/urlParse.js';
import { LogMessages } from '../utils/actorLog.js';
import { DETAIL_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import type { DepopRunState } from '../utils/runState.js';
import { safeErrorMessage } from '../utils/safeLog.js';

function collectTargets(input: ActorInput): string[] {
    const out: string[] = [];
    for (const slug of input.listingSlugs ?? []) {
        if (slug?.trim()) out.push(slug.trim());
    }
    for (const url of input.listingUrls ?? []) {
        if (!url?.trim()) continue;
        const parsed = parseDepopUrl(url);
        if (parsed.productId) out.push(parsed.productId);
        else if (parsed.productSlug) out.push(parsed.productSlug);
        else out.push(url.trim());
    }
    return [...new Set(out)];
}

export async function runListingDetails(
    input: ActorInput,
    client: DepopClient,
    ctx: RunContext,
    state: DepopRunState,
    maxItems: number,
): Promise<void> {
    const targets = collectTargets(input);
    if (!targets.length) {
        ctx.log.warning(LogMessages.detailsSkip);
        return;
    }

    const country = (input.country as 'US' | 'UK' | 'AU') ?? 'US';
    client.setCountry(country);

    ctx.log.info(`Listing Details: ${targets.length} target(s), up to ${DETAIL_CONCURRENCY} in parallel`);

    await mapWithConcurrency(targets, DETAIL_CONCURRENCY, async (target) => {
        if (!(await state.canContinue(maxItems))) return;
        ctx.log.info(LogMessages.detailsStart(target));
        try {
            let idOrSlug = target;
            if (target.includes('depop.com')) {
                const parsed = parseDepopUrl(target);
                idOrSlug = parsed.productId || parsed.productSlug || target;
            }
            const product = await client.getProduct(idOrSlug);
            if (!product || !product.id) {
                ctx.log.warning(LogMessages.detailsMissing(target));
                return;
            }
            const record = mapProductDetails(product, country);
            await ctx.pushData(record, `details:${product.id}`);
        } catch (e) {
            ctx.log.warning(`${LogMessages.detailsFailed(target)} (${safeErrorMessage(e)})`);
        }
    });

    ctx.log.info(LogMessages.detailsDone(await state.getTotalPushed()));
}
