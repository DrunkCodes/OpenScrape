/**
 * Pro Details — complete records for links the user already has.
 * A pro link yields that pro; a city or category link expands into every pro it
 * carries, so one paste can cover a whole market.
 */
import type { NormalizedInput, ProRecord, RunContext } from '../types.js';
import type { ProCard, ThumbtackClient } from '../utils/thumbtackClient.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';
import { LOOKUP_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import { mapProCard, parseLocation } from '../utils/mapping.js';
import { mapStandaloneProfile, publishPro, publishProBatch, type PipelineDeps } from '../utils/proPipeline.js';
import { cityCategoryFromLink, cityFromLink, classifyLink } from '../utils/linkTargets.js';

/** How many of a city's categories one city link expands into. */
const CITY_EXPANSION_LIMIT = 8;

export async function runProDetails(
    input: NormalizedInput,
    client: ThumbtackClient,
    ctx: RunContext,
    state: RunState,
): Promise<void> {
    const urls = input.proUrls;
    if (!urls.length) {
        ctx.log.warning(LogMessages.detailsSkip);
        return;
    }

    ctx.log.info(LogMessages.detailsStart(urls.length));
    const deps: PipelineDeps = { client, ctx, state, input };
    let saved = 0;

    await mapWithConcurrency(urls, LOOKUP_CONCURRENCY, async (url) => {
        if (!url || !(await state.canContinue(input.maxItems))) return;

        try {
            if (classifyLink(url) === 'pro') {
                const profile = await client.getProfile(url);
                if (!profile || !profile.graph.length) {
                    ctx.log.info(LogMessages.detailsMissing(url));
                    return;
                }
                const { record } = mapStandaloneProfile(profile.graph, url, 'pro_details');
                saved += await publishPro(record, deps, input.maxItems);
                return;
            }

            const place = cityCategoryFromLink(url);
            const city = place ?? cityFromLink(url);
            if (!city) {
                ctx.log.info(LogMessages.detailsMissing(url));
                return;
            }

            const slugs = place
                ? [place.categorySlug]
                : ((await client.getCityIndex(city.stateSlug, city.citySlug))?.slugs.slice(0, CITY_EXPANSION_LIMIT) ?? []);

            if (!slugs.length) {
                ctx.log.info(LogMessages.detailsMissing(url));
                return;
            }

            for (const slug of slugs) {
                if (!(await state.canContinue(input.maxItems))) return;
                const page = await client.getCategoryPage(city.stateSlug, city.citySlug, slug).catch(() => null);
                if (!page?.cards.length) continue;

                const records = page.cards.map((card) => toRecord(card, city, slug));
                const written = await publishProBatch(records, deps, input.maxItems);
                saved += written;
                if (written < records.length) return;
            }
        } catch {
            ctx.log.warning(LogMessages.detailsFailed(url));
        }
    });

    ctx.log.info(LogMessages.detailsDone(saved));
}

function toRecord(card: ProCard, place: { stateSlug: string; citySlug: string }, categorySlug: string): ProRecord {
    const location = parseLocation(`${place.citySlug.replace(/-/g, ' ')}, ${place.stateSlug}`);
    return mapProCard(card.pro, card.structured, {
        featureType: 'pro_details',
        category: null,
        categorySlug,
        stateAbbr: place.stateSlug.toUpperCase(),
        searchLocation: location?.label ?? null,
    });
}
