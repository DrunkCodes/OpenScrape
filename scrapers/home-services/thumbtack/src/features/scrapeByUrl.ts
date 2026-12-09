/**
 * Scrape By URL — collect whatever the user pastes.
 * Pro links, city links and city + category links all work; each link expands
 * into the pros it carries and every pro is streamed out as one row.
 */
import type { NormalizedInput, ProRecord, RunContext } from '../types.js';
import type { ThumbtackClient } from '../utils/thumbtackClient.js';
import type { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';
import { LOOKUP_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import { mapProCard, parseLocation } from '../utils/mapping.js';
import { mapStandaloneProfile, publishPro, publishProBatch, type PipelineDeps } from '../utils/proPipeline.js';
import { cityCategoryFromLink, cityFromLink, classifyLink } from '../utils/linkTargets.js';

/** How many of a city's categories one city link expands into. */
const CITY_EXPANSION_LIMIT = 8;

export async function runScrapeByUrl(
    input: NormalizedInput,
    client: ThumbtackClient,
    ctx: RunContext,
    state: RunState,
): Promise<void> {
    const urls = input.scrapeUrls;
    if (!urls.length) {
        ctx.log.warning(LogMessages.scrapeSkip);
        return;
    }

    ctx.log.info(LogMessages.scrapeStart(urls.length));
    const deps: PipelineDeps = { client, ctx, state, input };
    let saved = 0;

    await mapWithConcurrency(urls, LOOKUP_CONCURRENCY, async (url) => {
        if (!url || !(await state.canContinue(input.maxItems))) return;

        try {
            if (classifyLink(url) === 'pro') {
                const profile = await client.getProfile(url);
                if (!profile || !profile.graph.length) {
                    ctx.log.info(LogMessages.scrapeMissing(url));
                    return;
                }
                const { record } = mapStandaloneProfile(profile.graph, url, 'scrape_by_url');
                saved += await publishPro(record, deps, input.maxItems);
                return;
            }

            const place = cityCategoryFromLink(url);
            const city = place ?? cityFromLink(url);
            if (!city) {
                ctx.log.info(LogMessages.scrapeMissing(url));
                return;
            }

            const slugs = place
                ? [place.categorySlug]
                : ((await client.getCityIndex(city.stateSlug, city.citySlug))?.slugs.slice(0, CITY_EXPANSION_LIMIT) ?? []);

            if (!slugs.length) {
                ctx.log.info(LogMessages.scrapeMissing(url));
                return;
            }

            for (const slug of slugs) {
                if (!(await state.canContinue(input.maxItems))) return;
                const page = await client.getCategoryPage(city.stateSlug, city.citySlug, slug).catch(() => null);
                if (!page?.cards.length) continue;

                const location = parseLocation(`${city.citySlug.replace(/-/g, ' ')}, ${city.stateSlug}`);
                const records: ProRecord[] = page.cards.map((card) =>
                    mapProCard(card.pro, card.structured, {
                        featureType: 'scrape_by_url',
                        categorySlug: slug,
                        stateAbbr: city.stateSlug.toUpperCase(),
                        searchLocation: location?.label ?? null,
                    }),
                );

                const written = await publishProBatch(records, deps, input.maxItems);
                saved += written;
                if (written < records.length) return;
            }
        } catch {
            ctx.log.warning(LogMessages.scrapeFailed(url));
        }
    });

    ctx.log.info(LogMessages.scrapeDone(saved));
}
