import { gotScraping } from 'got-scraping';

import { describeSourceFailure } from './actorLog.js';

const DATA_ORIGIN = 'https://graphql.aws.mapquest.com/';
const SITE_ORIGIN = 'https://www.mapquest.com';
const CLIENT_NAME = 'com.mapquest.consumer';
const CLIENT_VERSION = '2.0.0-client';

const SEARCH_QUERY = [
    'query SearchQuery($coordinates: GeoPointInput!, $filter: SearchInput!, $first: Int = 20) {',
    '  search(location: { near: $coordinates }, filter: $filter, first: $first) {',
    '    searchTerm',
    '    nodes {',
    '      ... on Place {',
    '        id',
    '        name',
    '        coordinates { latitude longitude }',
    '        description',
    '        location { street secondary region postcode locality }',
    '        url',
    '      }',
    '      ... on GenericBusiness {',
    '        categories { nodes { name } primary { node { name } } }',
    '        phone',
    '        photos { primary { caption url } }',
    '        price',
    '        rating { provider value }',
    '        reviews { totalCount }',
    '      }',
    '    }',
    '  }',
    '}',
    '',
].join('\n');

const SUGGEST_QUERY = [
    'query GetSuggestions($location: SearchLocationInput!, $categories: Boolean, $query: NonEmptyString!, $useFacets: Boolean, $hereBeforeFacets: Boolean) {',
    '  autosuggest(categories: $categories location: $location query: $query first: 7 useFacets: $useFacets hereBeforeFacets: $hereBeforeFacets) {',
    '    edges {',
    '      node {',
    '        ... on Place {',
    '          id',
    '          name',
    '          location { formatted street locality }',
    '          coordinates { latitude longitude }',
    '          url',
    '        }',
    '      }',
    '    }',
    '  }',
    '}',
    '',
].join('\n');

const VIEWER_QUERY = [
    'query GetUserLocation {',
    '  viewer {',
    '    location {',
    '      coordinates { latitude longitude }',
    '      country',
    '      region',
    '      locality',
    '    }',
    '  }',
    '}',
    '',
].join('\n');

export interface MapCenter {
    latitude: number;
    longitude: number;
    zoom: number;
}

export interface MapquestClientOptions {
    /** May be async — hands out a fresh session URL per call. */
    getProxyUrl: () => string | undefined | Promise<string | undefined>;
    timeoutMs?: number;
    requestDelayMs?: number;
    log?: (message: string) => void;
}

export interface PlaceSearchParams {
    query: string;
    latitude: number;
    longitude: number;
    first: number;
}

export interface RawMqLocation {
    street?: string | null;
    secondary?: string | null;
    region?: string | null;
    postcode?: string | null;
    locality?: string | null;
    formatted?: string | null;
}

/** One business card from a keyword search. */
export interface RawMqNode {
    id: string;
    name: string;
    description?: string | null;
    url?: string | null;
    coordinates?: { latitude?: number | null; longitude?: number | null } | null;
    location?: RawMqLocation | null;
    phone?: string | null;
    price?: string | null;
    rating?: { provider?: string | null; value?: number | null } | null;
    reviews?: { totalCount?: number | null } | null;
    categories?: string[];
    primaryCategory?: string | null;
    photoUrl?: string | null;
}

export interface PlaceSearchResult {
    searchTerm: string | null;
    nodes: RawMqNode[];
}

/**
 * Live-data client used by every collection feature. Handles per-request
 * proxy sessions, pacing, timeouts and transient-failure retries so the
 * features above it stay focused on data.
 */
export class MapquestClient {
    private readonly getProxyUrl: () => string | undefined | Promise<string | undefined>;
    private readonly timeoutMs: number;
    private readonly requestDelayMs: number;
    private readonly log: (message: string) => void;

    constructor(options: MapquestClientOptions) {
        this.getProxyUrl = options.getProxyUrl;
        this.timeoutMs = options.timeoutMs ?? 45_000;
        this.requestDelayMs = Math.max(0, options.requestDelayMs ?? 150);
        this.log = options.log ?? (() => {});
    }

    private async applyDelay(): Promise<void> {
        if (!this.requestDelayMs) return;
        const jitter = this.requestDelayMs * 0.4;
        const delay = this.requestDelayMs + (Math.random() * 2 - 1) * jitter;
        await new Promise((resolve) => setTimeout(resolve, Math.max(0, delay)));
    }

    private async postQuery(operationName: string, query: string, variables: Record<string, unknown>): Promise<unknown> {
        const proxyUrl = await this.getProxyUrl();
        await this.applyDelay();

        try {
            const response = await gotScraping({
                url: DATA_ORIGIN,
                method: 'POST',
                proxyUrl,
                json: { operationName, query, variables },
                responseType: 'json',
                timeout: { request: this.timeoutMs },
                retry: { limit: 3, methods: ['POST'] },
                headerGeneratorOptions: {
                    browsers: [{ name: 'chrome' }],
                    devices: ['desktop'],
                    locale: 'en-US',
                },
                headers: {
                    Origin: SITE_ORIGIN,
                    Referer: `${SITE_ORIGIN}/`,
                    'X-GraphQL-Client-Name': CLIENT_NAME,
                    'X-GraphQL-Client-Version': CLIENT_VERSION,
                },
            });
            if (response.statusCode !== 200) {
                throw new Error(`the data source declined the request (status ${response.statusCode})`);
            }
            return response.body;
        } catch (error) {
            // Never let the raw error through: it can carry the request URL, its
            // payload, or the proxy endpoint, all of which are internal.
            const safeMessage = describeSourceFailure(error);
            this.log(`Could not read the data source — ${safeMessage}`);
            throw new Error(safeMessage);
        }
    }

    private async fetchPageHtml(url: string, timeoutMs = 30_000): Promise<string | null> {
        try {
            const response = await gotScraping({
                url,
                proxyUrl: await this.getProxyUrl(),
                responseType: 'text',
                timeout: { request: timeoutMs },
                retry: { limit: 2, methods: ['GET'] },
                headerGeneratorOptions: {
                    browsers: [{ name: 'chrome' }],
                    devices: ['desktop'],
                    locale: 'en-US',
                },
                headers: { Referer: `${SITE_ORIGIN}/` },
            });
            if (response.statusCode !== 200) return null;
            const body = response.body;
            return typeof body === 'string' && body.length ? body : null;
        } catch {
            return null;
        }
    }

    /** Keyword search for places near a centre point. */
    async searchPlaces(params: PlaceSearchParams): Promise<PlaceSearchResult> {
        const first = Math.max(1, Math.min(Math.floor(params.first) || 10, 50));
        const body = (await this.postQuery('SearchQuery', SEARCH_QUERY, {
            coordinates: { latitude: params.latitude, longitude: params.longitude },
            filter: { query: params.query },
            first,
        })) as { data?: { search?: { searchTerm?: string | null; nodes?: RawMqNode[] } } };

        const search = body?.data?.search;
        const raw = Array.isArray(search?.nodes) ? (search?.nodes ?? []) : [];
        const nodes: RawMqNode[] = [];
        for (const item of raw) {
            const node = item as RawMqNode & {
                categories?: { nodes?: Array<{ name?: string }>; primary?: { node?: { name?: string } } } | null;
                photos?: { primary?: { url?: string } } | null;
            };
            if (!node?.id) continue;
            const catObj = node.categories as unknown as {
                nodes?: Array<{ name?: string }>;
                primary?: { node?: { name?: string } };
            } | null;
            const names = Array.isArray(catObj?.nodes)
                ? catObj.nodes.map((entry) => entry?.name).filter((name): name is string => Boolean(name))
                : [];
            nodes.push({
                ...node,
                categories: names,
                primaryCategory: catObj?.primary?.node?.name ?? names[0] ?? null,
                photoUrl: node.photos?.primary?.url ?? null,
            });
        }
        return { searchTerm: search?.searchTerm ?? null, nodes };
    }

    /** Type-ahead lookup — also resolves a typed place name to coordinates. */
    async suggestPlaces(
        text: string,
        near: { latitude: number; longitude: number },
    ): Promise<RawMqNode[]> {
        const body = (await this.postQuery('GetSuggestions', SUGGEST_QUERY, {
            query: text,
            location: { near },
            useFacets: false,
            hereBeforeFacets: false,
        })) as { data?: { autosuggest?: { edges?: Array<{ node?: RawMqNode }> } } };

        const edges = body?.data?.autosuggest?.edges ?? [];
        return edges.map((edge) => edge?.node).filter((node): node is RawMqNode => Boolean(node?.id));
    }

    /** Viewer centre derived from the current network location. */
    async fetchViewerCenter(): Promise<{ latitude: number; longitude: number } | null> {
        try {
            const body = (await this.postQuery('GetUserLocation', VIEWER_QUERY, {})) as {
                data?: { viewer?: { location?: { coordinates?: { latitude?: number; longitude?: number } } } };
            };
            const coords = body?.data?.viewer?.location?.coordinates;
            if (typeof coords?.latitude === 'number' && typeof coords?.longitude === 'number') {
                return { latitude: coords.latitude, longitude: coords.longitude };
            }
        } catch {
            // Non-fatal: callers fall back to a default centre.
        }
        return null;
    }

    /**
     * Resolve a free-text location (city, neighbourhood, address) to search
     * coordinates, preferring an exact typed-place match.
     */
    async resolveCenter(
        location: string,
        hint: { latitude: number; longitude: number },
    ): Promise<{ latitude: number; longitude: number }> {
        const text = (location ?? '').trim();
        if (!text) return hint;
        try {
            const suggestions = await this.suggestPlaces(text, hint);
            const withCoords = suggestions.find(
                (node) =>
                    typeof node.coordinates?.latitude === 'number' &&
                    typeof node.coordinates?.longitude === 'number',
            );
            if (withCoords?.coordinates) {
                return {
                    latitude: withCoords.coordinates.latitude as number,
                    longitude: withCoords.coordinates.longitude as number,
                };
            }
        } catch {
            // Non-fatal: fall through to the hint centre.
        }
        return hint;
    }

    /** Full business page markup for detail enrichment. */
    async fetchPlacePage(url: string): Promise<string | null> {
        return this.fetchPageHtml(url);
    }

    /** Fetches a business website for email/social discovery. */
    async fetchWebsiteHtml(url: string): Promise<string | null> {
        return this.fetchPageHtml(url, 15_000);
    }
}
