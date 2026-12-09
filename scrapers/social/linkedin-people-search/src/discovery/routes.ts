import type { LinkedInKind } from './extract.js';
import type { NativeEngine } from './sources/searchEngines.js';

export type UnconventionalSource = 'linkedin-jobs' | 'ddgs' | 'none';

export interface EntityRoute {
    primary: UnconventionalSource;
    /** Native HTML engines (fast when not rate-limited). */
    engines: NativeEngine[];
    /** ddgs backend string when falling back (reverse-engineered APIs). */
    ddgsBackend: string;
    maxQueryVariants: number;
    timeoutMs: number;
    /** Min gap between consecutive search requests (rate-limit protection). */
    minGapMs: number;
    braveRetries: number;
}

/**
 * Entity-specific routing (benchmarked + stress-tested):
 *   People    → Brave HTML (fast) → ddgs bing,brave fallback (reliable under load)
 *   Companies → LinkedIn jobs API (100% stress pass) → ddgs bing supplement
 */
export const ENTITY_ROUTES: Record<LinkedInKind, EntityRoute> = {
    in: {
        primary: 'none',
        engines: ['brave'],
        ddgsBackend: 'bing,brave',
        maxQueryVariants: 2,
        timeoutMs: 18_000,
        minGapMs: 1000,
        braveRetries: 1,
    },
    company: {
        primary: 'linkedin-jobs',
        engines: ['brave'],
        ddgsBackend: 'bing',
        maxQueryVariants: 12,
        timeoutMs: 18_000,
        minGapMs: 400,
        braveRetries: 1,
    },
    posts: {
        primary: 'none',
        engines: ['brave'],
        ddgsBackend: 'bing,brave',
        maxQueryVariants: 12,
        timeoutMs: 18_000,
        minGapMs: 600,
        braveRetries: 1,
    },
};

export function routeForKind(kind: LinkedInKind): EntityRoute {
    return ENTITY_ROUTES[kind];
}

export function resolveEngines(kind: LinkedInKind, provider: string): NativeEngine[] {
    const route = routeForKind(kind);
    if (provider === 'brave') return ['brave'];
    if (provider === 'bing') return ['bing'];
    if (provider === 'duckduckgo') return ['duckduckgo', 'duckduckgo-lite'];
    if (provider === 'google') return ['google'];
    return route.engines;
}
