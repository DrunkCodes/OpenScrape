import { buildEventsListUrl } from '../config/yelpEventsFilters.js';
import { appendListPageToUrl } from '../parsers/urlScraper.js';
import { parseEventsFromHtml, toEventsRecord } from '../parsers/events.js';
import type { ActorInput, RunContext } from '../types.js';
import { applyEventFilters, eventFiltersFromInput } from '../utils/filters.js';
import type { YelpClient } from '../utils/yelpClient.js';

function extractFindLocFromUrl(url: string): string | null {
    try {
        return new URL(url).searchParams.get('find_loc')?.trim() || null;
    } catch {
        return null;
    }
}

function resolveEventsUrls(input: ActorInput): string[] {
    const urls = [...(input.eventsUrls ?? [])];
    if (input.eventsLocation?.trim()) {
        urls.unshift(buildEventsListUrl(input));
    }
    return [...new Set(urls.map((url) => url.trim()).filter(Boolean))];
}

export async function runEvents(
    input: ActorInput,
    client: YelpClient,
    ctx: RunContext,
): Promise<void> {
    const urls = resolveEventsUrls(input);
    if (!urls.length) {
        ctx.log.warning('Events enabled but no eventsLocation/eventsUrls — skipping');
        return;
    }

    const locale = input.locale ?? 'US';
    const maxItems = input.eventsMaxItems ?? input.maxItems ?? 20;
    const maxPages = Math.min(20, Math.ceil(maxItems / 10) + 1);
    const postFilters = eventFiltersFromInput(input);

    let totalPushed = 0;

    for (const sourceUrl of urls) {
        ctx.log.info(`Events: "${sourceUrl}" — target ${maxItems} event(s)`);

        const seen = new Set<string>();
        let sourcePushed = 0;
        const sessionKey = `events_${extractFindLocFromUrl(sourceUrl) ?? sourceUrl}`;

        for (let page = 1; page <= maxPages && sourcePushed < maxItems; page += 1) {
            const pageUrl = appendListPageToUrl(sourceUrl, page);
            ctx.log.info(`Events: fetching page ${page}`);

            const html = await client.fetchHtml(pageUrl, {
                sessionKey,
                referer: page > 1 ? appendListPageToUrl(sourceUrl, page - 1) : undefined,
            });

            const pageEvents = parseEventsFromHtml(html, pageUrl);
            if (!pageEvents.length) {
                ctx.log.info(`No events on page ${page}`);
                break;
            }

            for (const event of pageEvents) {
                if (sourcePushed >= maxItems) break;

                const key = event.eventId ?? event.url;
                if (seen.has(key)) continue;
                if (!applyEventFilters(event, postFilters, ctx.filterStats)) continue;

                seen.add(key);
                const record = toEventsRecord(event, locale);
                const canContinue = await ctx.pushData(record);
                if (!canContinue) {
                    ctx.log.info(`Events total: ${totalPushed} record(s) pushed (spend limit)`);
                    return;
                }
                sourcePushed += 1;
                totalPushed += 1;
            }

            if (pageEvents.length < 10 || sourcePushed >= maxItems) break;
        }

        ctx.log.info(`Events "${sourceUrl}": pushed ${sourcePushed} record(s)`);
    }

    ctx.log.info(`Events total: ${totalPushed} record(s) pushed`);
}
