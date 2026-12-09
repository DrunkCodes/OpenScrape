/**
 * State-level pages are overviews: they list the state's cities, and the results
 * live on those city pages. A task that names only a state therefore has to work
 * through the cities it lists, which is what these helpers provide.
 */
import type { FindLawClient } from './findlawClient.js';

/** Safety ceiling on how many city pages one statewide task will work through. */
export const MAX_STATE_CITIES = 60;

/** Appends the requested result set to a location path or URL. */
export function withDepth(pathOrUrl: string, depth: number): string {
    const url = pathOrUrl.startsWith('http') ? pathOrUrl : `https://lawyers.findlaw.com${pathOrUrl}`;
    if (depth <= 1) return url;
    return `${url}${url.includes('?') ? '&' : '?'}page=${depth}`;
}

function pathOf(url: string): string | null {
    try {
        return new URL(url).pathname.replace(/\/$/, '');
    } catch {
        return null;
    }
}

/**
 * City pages reachable from a state overview — the links exactly one path
 * segment below it. Returns absolute paths, sorted and de-duplicated. Returns an
 * empty list when the page cannot be read; the caller decides how to report it.
 */
export async function discoverCitiesUnder(
    client: FindLawClient,
    stateUrl: string,
): Promise<string[]> {
    let $: Awaited<ReturnType<FindLawClient['fetchCheerio']>>;
    try {
        $ = await client.fetchCheerio(stateUrl, { expect: 'FindLaw' });
    } catch {
        return [];
    }

    const basePath = pathOf(stateUrl);
    if (!basePath) return [];

    const slugs = new Set<string>();
    $('a[href]').each((_: number, el: any) => {
        const href = $(el).attr('href');
        if (!href) return;
        const path = href.startsWith('http') ? pathOf(href) : href.split('#')[0].split('?')[0];
        if (!path || !path.startsWith(`${basePath}/`)) return;
        const rest = path.slice(basePath.length + 1).replace(/\/$/, '');
        if (!rest || rest.includes('/')) return;
        if (!/^[a-z0-9-]+$/.test(rest)) return;
        slugs.add(rest);
    });

    return [...slugs].sort().slice(0, MAX_STATE_CITIES).map((slug) => `${basePath}/${slug}/`);
}
