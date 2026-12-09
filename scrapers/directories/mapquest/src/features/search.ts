import type { MapquestClient, RawMqNode } from '../utils/mapquestClient.js';
import type { NormalizedSearchTask } from '../types.js';

const US_DEFAULT_CENTER = { latitude: 39.5, longitude: -98.35, zoom: 11 };

/** Max results one keyword search can return. */
export const MAX_RESULTS_PER_TASK = 50;

export interface SearchOptions {
    maxPagesPerQuery: number;
}

export interface SearchResult {
    entities: RawMqNode[];
    pagesFetched: number;
    duplicatesSkipped: number;
}

export function taskCenter(task: NormalizedSearchTask): { latitude: number; longitude: number; zoom: number } {
    if (task.latitude !== null && task.longitude !== null) {
        return { latitude: task.latitude, longitude: task.longitude, zoom: task.zoom };
    }
    return US_DEFAULT_CENTER;
}

export function buildMapquestPlaceUrl(title: string, mqId: string): string {
    const slug = title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 80);
    const id = String(mqId ?? '').replace(/^mq:/, '');
    return `https://www.mapquest.com/us/${slug || 'place'}-${id}`;
}

/**
 * Resolve the centre point for a task: explicit coordinates win, otherwise the
 * typed location is resolved to coordinates, otherwise the viewer centre is
 * used with a national fallback.
 */
export async function resolveTaskCenter(
    task: NormalizedSearchTask,
    client: MapquestClient,
): Promise<{ latitude: number; longitude: number }> {
    if (task.latitude !== null && task.longitude !== null) {
        return { latitude: task.latitude, longitude: task.longitude };
    }
    const viewer = await client.fetchViewerCenter().catch(() => null);
    const hint = viewer ?? { latitude: US_DEFAULT_CENTER.latitude, longitude: US_DEFAULT_CENTER.longitude };
    if (!task.location.trim()) return hint;
    return client.resolveCenter(task.location, hint);
}

/**
 * Collects one task's local businesses. The source returns up to
 * MAX_RESULTS_PER_TASK matches per keyword search in a single response.
 */
export async function searchTask(
    task: NormalizedSearchTask,
    client: MapquestClient,
    _options: SearchOptions,
): Promise<SearchResult> {
    const center = await resolveTaskCenter(task, client);
    const first = Math.max(1, Math.min(task.placesPerQuery, MAX_RESULTS_PER_TASK));

    const result = await client.searchPlaces({
        query: task.query,
        latitude: center.latitude,
        longitude: center.longitude,
        first,
    });

    const entities: RawMqNode[] = [];
    const seen = new Set<string>();
    let duplicatesSkipped = 0;
    for (const node of result.nodes) {
        if (!node?.id || seen.has(node.id)) {
            duplicatesSkipped += 1;
            continue;
        }
        seen.add(node.id);
        entities.push(node);
        if (entities.length >= task.placesPerQuery) break;
    }

    return { entities, pagesFetched: 1, duplicatesSkipped };
}
