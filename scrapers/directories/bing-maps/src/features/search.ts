import { BingClient, type MapCenter } from '../utils/bingClient.js';
import { parseSearchPage, type RawBingEntity } from '../parsers/entity.js';
import type { NormalizedSearchTask } from '../types.js';

const US_DEFAULT_CENTER: MapCenter = { latitude: 39.5, longitude: -98.35, zoom: 11 };

export interface SearchOptions {
    maxPagesPerQuery: number;
}

export interface SearchResult {
    entities: RawBingEntity[];
    pagesFetched: number;
    duplicatesSkipped: number;
}

export function taskCenter(task: NormalizedSearchTask): MapCenter {
    if (task.latitude !== null && task.longitude !== null) {
        return { latitude: task.latitude, longitude: task.longitude, zoom: task.zoom };
    }
    return US_DEFAULT_CENTER;
}

export function buildLocalQuery(task: NormalizedSearchTask): string {
    const location = task.location.trim();
    if (!location) return task.query;
    if (task.query.toLowerCase().includes(location.toLowerCase())) return task.query;
    return `${task.query} in ${location}`;
}

export function buildBingPlaceUrl(title: string, ypid: string): string {
    const q = encodeURIComponent(title);
    const filters = encodeURIComponent(`ypid:"${ypid}"`);
    return `https://www.bing.com/maps?q=${q}&filters=${filters}`;
}

/**
 * Collects one task's local businesses, page by page.
 * Stops when: no new businesses, an empty page, placesPerQuery reached, or
 * maxPagesPerQuery reached.
 */
export async function searchTask(
    task: NormalizedSearchTask,
    client: BingClient,
    options: SearchOptions,
): Promise<SearchResult> {
    const query = buildLocalQuery(task);
    const center = taskCenter(task);
    const perPage = BingClient.resultsPerPage;

    const entities: RawBingEntity[] = [];
    const seen = new Set<string>();
    let duplicatesSkipped = 0;
    let pagesFetched = 0;

    const maxPages = Math.max(
        1,
        Math.min(options.maxPagesPerQuery, Math.ceil(task.placesPerQuery / perPage)),
    );

    for (let page = 0; page < maxPages; page += 1) {
        const first = page * perPage;
        const html = await client.fetchSearchPage({ query, first, center });
        pagesFetched += 1;

        const parsed = parseSearchPage(html);
        if (!parsed.length) break;

        let newOnPage = 0;
        for (const item of parsed) {
            const id = item.raw.entity?.id ?? '';
            if (!id || seen.has(id)) {
                duplicatesSkipped += 1;
                continue;
            }
            seen.add(id);
            entities.push(item.raw);
            newOnPage += 1;
        }

        if (entities.length >= task.placesPerQuery) break;
        if (newOnPage === 0) break;
    }

    return { entities, pagesFetched, duplicatesSkipped };
}
