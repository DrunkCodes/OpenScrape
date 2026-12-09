/** Full restaurant profiles from detail pages (URLs or numeric IDs). */
import * as cheerio from 'cheerio';
import { createFetchLane, type FetchLane } from '../clients/opentableClient.js';
import {
    extractInitialState,
    parseRestaurant,
    parseRestaurantFromHtml,
    type RawRestaurant,
} from '../parsers/restaurant.js';
import type { NormalizedInput, RestaurantRecord, RunLogger } from '../types.js';
import { LogMessages } from '../utils/actorLog.js';
import { enrichRestaurantContacts } from '../utils/contactEnrichment.js';
import type { ScanState } from '../utils/scanState.js';

/**
 * Parallel profile workers, each on its own isolated fetch lane (own warm
 * session and own proxy IP) so concurrent collection never interferes.
 */
const DETAILS_CONCURRENCY = 4;

function pathForUrl(url: string): string {
    if (/^https?:\/\//i.test(url)) {
        try {
            const parsed = new URL(url);
            return `${parsed.pathname}${parsed.search}`;
        } catch {
            return url;
        }
    }
    return url.startsWith('/') ? url : `/${url}`;
}

function canonicalRestaurantUrl(raw: string | null): string | null {
    if (!raw) return null;
    if (raw.startsWith('//')) raw = `https:${raw}`;
    if (raw.startsWith('/')) return `https://www.opentable.com${raw}`;
    return raw.replace(/^https?:\/\/www\.opentable\.[a-z.]+/i, 'https://www.opentable.com');
}

export async function runRestaurantDetails(
    input: NormalizedInput,
    client: FetchLaneHost,
    log: RunLogger,
    state: ScanState,
): Promise<number> {
    const urls: string[] = [...input.restaurantUrls];
    for (const id of input.restaurantIds) {
        urls.push(`/r/restaurant-${id}`);
    }
    if (!urls.length) return 0;

    log.info(LogMessages.detailsStart(urls.length));

    // Lanes warm lazily on first fetch, so unused lanes cost nothing.
    const lanes: FetchLane[] = Array.from(
        { length: DETAILS_CONCURRENCY },
        (_, i) => createFetchLane(client, i + 1),
    );

    try {
        // Fan out: workers pull the next URL from the shared cursor as soon as
        // they free up, each through its own lane.
        let cursor = 0;
        const worker = async (): Promise<number> => {
            let collected = 0;
            while (state.canContinue(input.maxItems)) {
                const index = cursor;
                cursor += 1;
                if (index >= urls.length) break;
                const record = await buildRecord(urls[index]!, lanes[index % lanes.length]!, input, log);
                if (!record) continue;
                if (!(await state.push(record, input.maxItems))) break;
                collected += 1;
                log.info(LogMessages.detailSaved(record.name ?? 'restaurant'));
            }
            return collected;
        };

        const counts = await Promise.all(
            Array.from({ length: Math.min(DETAILS_CONCURRENCY, urls.length) }, worker),
        );
        const total = counts.reduce((sum, count) => sum + count, 0);
        return total;
    } finally {
        await Promise.all(lanes.map((lane) => lane.dispose()));
    }
}

/** Anything that can create isolated fetch lanes (the main client). */
type FetchLaneHost = Parameters<typeof createFetchLane>[0];

async function buildRecord(
    rawUrl: string,
    lane: FetchLane,
    input: NormalizedInput,
    log: RunLogger,
): Promise<RestaurantRecord | null> {
    try {
        const html = await lane.fetchHtml(pathForUrl(rawUrl));
        const $ = cheerio.load(html);

        let record: RestaurantRecord | null = null;

        let script = $('script#primary-window-vars').text();
        if (!script) {
            const match = html.match(/id=["']primary-window-vars["'][^>]*>([\s\S]*?)<\/script>/i);
            script = match?.[1] ?? '';
        }

        if (script) {
            try {
                const parsed = JSON.parse(script);
                const windowVars = (parsed.windowVariables ?? parsed) as Record<string, unknown>;
                const initialState = extractInitialState(windowVars);
                if (initialState) {
                    const root = initialState as {
                        restaurantProfile?: { restaurant?: RawRestaurant };
                        restaurant?: RawRestaurant;
                        header?: RawRestaurant;
                        multiSearch?: { restaurants?: RawRestaurant[] };
                    };
                    const raw = root.restaurantProfile?.restaurant ?? root.restaurant ?? root.header;
                    if (raw?.restaurantId) {
                        record = parseRestaurant(raw, 'restaurant_details');
                    } else if (root.multiSearch?.restaurants?.length) {
                        record = parseRestaurant(root.multiSearch.restaurants[0]!, 'restaurant_details');
                    }
                }
            } catch {
                /* fall through to HTML parsing */
            }
        }

        if (!record) record = parseRestaurantFromHtml($, pathForUrl(rawUrl));
        if (!record) {
            log.warning(LogMessages.detailFailed);
            return null;
        }

        record.url = canonicalRestaurantUrl(record.url) ?? canonicalRestaurantUrl(rawUrl);

        if (input.enrichContacts) {
            // The profile page is already in hand — reuse it so enrichment
            // does not download it a second time.
            try {
                await enrichRestaurantContacts(lane, record, html);
            } catch {
                log.warning(LogMessages.contactsFailed);
            }
        }

        return record;
    } catch {
        log.warning(LogMessages.detailFailed);
        return null;
    }
}
