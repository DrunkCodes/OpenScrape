import { gotScraping } from 'got-scraping';
import type { SerpProvider } from '../types.js';
import type { LinkedInKind } from './extract.js';
import { planQueries, type EntitySearchFilters } from './queryPlanner.js';
import {
    buildPeopleFilters,
    expandAlphabetQueries,
    maxQueryVariantsForTarget,
    pagesPerQuery,
    type PeopleSearchFilters,
} from './peopleSearch.js';
import { resolveEngines, routeForKind } from './routes.js';
import { runNativeEngine } from './sources/searchEngines.js';
import { searchViaDdgs } from './sources/ddgs.js';
import { discoverViaWikidata } from './sources/wikidata.js';
import type { LinkedInClient } from '../utils/linkedinClient.js';
import type { DiscoveryQuery } from './queryPlanner.js';
import { LogMessages } from '../utils/actorLog.js';

export interface DiscoveryOptions {
    provider: SerpProvider;
    serpApiKey?: string;
    getProxyUrl?: () => Promise<string | undefined>;
    linkedInClient?: LinkedInClient;
    location?: string;
    log?: (message: string) => void;
}

export interface DiscoverOptions {
    peopleFilters?: Partial<PeopleSearchFilters>;
    /** Invoked for each newly discovered URL. Return `false` to stop discovery early. */
    onUrl?: (url: string) => Promise<boolean | void>;
}

export interface DiscoveryResult {
    urls: string[];
    count: number;
    sources: Record<string, number>;
    ms: number;
}

type UrlAddFn = (urls: string[], source: string) => Promise<void>;

let lastSearchAt = 0;

async function rateLimitPause(minGapMs: number): Promise<void> {
    const wait = minGapMs - (Date.now() - lastSearchAt);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastSearchAt = Date.now();
}

export class DiscoveryEngine {
    private readonly provider: SerpProvider;
    private readonly serpApiKey?: string;
    private readonly getProxyUrl?: () => Promise<string | undefined>;
    private readonly linkedInClient?: LinkedInClient;
    private readonly location?: string;
    private readonly log?: (message: string) => void;
    private ddgsOnlyMode = false;

    constructor(options: DiscoveryOptions) {
        this.provider = options.provider;
        this.serpApiKey = options.serpApiKey?.trim() || undefined;
        this.getProxyUrl = options.getProxyUrl;
        this.linkedInClient = options.linkedInClient;
        this.location = options.location?.trim() || undefined;
        this.log = options.log;
    }

    async discover(query: string, limit: number, options?: DiscoverOptions): Promise<string[]> {
        return (await this.discoverDetailed(query, limit, options)).urls;
    }

    async discoverDetailed(
        query: string,
        limit: number,
        options?: DiscoverOptions,
    ): Promise<DiscoveryResult>;
    async discoverDetailed(
        query: string,
        kind: LinkedInKind,
        limit: number,
        options?: DiscoverOptions,
    ): Promise<DiscoveryResult>;
    async discoverDetailed(
        query: string,
        kindOrLimit: LinkedInKind | number,
        limitOrOptions?: number | DiscoverOptions,
        optionsMaybe?: DiscoverOptions,
    ): Promise<DiscoveryResult> {
        const kind: LinkedInKind = 'in';
        let limit: number;
        let options: DiscoverOptions | undefined;

        if (typeof kindOrLimit === 'number') {
            limit = kindOrLimit;
            options = limitOrOptions as DiscoverOptions | undefined;
        } else {
            limit = limitOrOptions as number;
            options = optionsMaybe;
        }

        const t0 = Date.now();
        const found = new Set<string>();
        const sources: Record<string, number> = {};
        const route = routeForKind(kind);

        const entityFilters = this.buildEntityFilters(query, options);
        const peopleFilters = buildPeopleFilters(query, options?.peopleFilters, this.location);

        let aborted = false;
        const isDone = () => aborted || found.size >= limit;

        const add: UrlAddFn = async (urls, source) => {
            if (isDone()) return;
            let n = 0;
            for (const u of urls) {
                if (isDone()) break;
                if (!found.has(u)) {
                    found.add(u);
                    n += 1;
                    if (options?.onUrl) {
                        const keepGoing = await options.onUrl(u);
                        if (keepGoing === false) {
                            aborted = true;
                            break;
                        }
                    }
                }
            }
            if (n) sources[source] = (sources[source] ?? 0) + n;
        };

        const queryVariants = planQueries(query, this.location, entityFilters, limit);
        const maxPages = pagesPerQuery(limit, queryVariants.length);
        const maxVariants = maxQueryVariantsForTarget(limit);

        const skipBrave = this.ddgsOnlyMode;
        if (skipBrave) this.log?.(LogMessages.searchFallback);

        if (!isDone() && this.shouldUseNative() && !skipBrave) {
            const limited = await this.runPaginatedNativeSearch(
                queryVariants.slice(0, maxVariants),
                kind,
                found,
                add,
                route,
                maxPages,
                isDone,
            );
            if (limited) {
                this.ddgsOnlyMode = true;
                this.log?.(LogMessages.searchRateLimit);
            }
        }

        if (!isDone()) {
            const ddgsBackend = this.ddgsOnlyMode ? 'bing' : route.ddgsBackend;
            const ddgsPages = Math.max(maxPages, this.ddgsOnlyMode ? 8 : 3);
            await this.runPaginatedDdgs(
                queryVariants.slice(0, maxVariants),
                kind,
                limit,
                found,
                add,
                route,
                ddgsBackend,
                ddgsPages,
                isDone,
            );
        }

        if (!isDone() && limit >= 40) {
            const alphaQueries = expandAlphabetQueries(peopleFilters, limit, found.size);
            if (alphaQueries.length) {
                this.log?.(LogMessages.searchExpand(found.size, limit));
                await this.runPaginatedDdgs(
                    alphaQueries,
                    kind,
                    limit,
                    found,
                    add,
                    route,
                    this.ddgsOnlyMode ? 'bing' : route.ddgsBackend,
                    Math.min(3, maxPages),
                    isDone,
                );
            }
        }

        if (!isDone() && found.size === 0 && !this.ddgsOnlyMode) {
            this.ddgsOnlyMode = true;
            this.log?.(LogMessages.searchFallback);
        }

        if (!isDone() && found.size === 0 && this.linkedInClient) {
            const wikiUrls = await discoverViaWikidata(
                {
                    guestRequest: (url, opts) =>
                        this.linkedInClient!.guestRequest(url, {
                            searchParams: opts?.searchParams,
                            accept: 'application/json',
                        }),
                    log: this.log,
                },
                query,
                'in',
                limit,
            );
            await add(wikiUrls, 'wikidata');
        }

        if (!isDone() && found.size < limit && this.serpApiKey && this.provider !== 'native') {
            await add(await this.serpApiFallback(query, limit - found.size), 'serpapi');
        }

        const ms = Date.now() - t0;
        this.log?.(LogMessages.searchComplete(query, found.size, limit, ms));

        return {
            urls: options?.onUrl ? [] : [...found].slice(0, limit),
            count: found.size,
            sources,
            ms,
        };
    }

    private buildEntityFilters(query: string, options?: DiscoverOptions): EntitySearchFilters | undefined {
        if (options?.peopleFilters) {
            return { people: { keywords: query, ...options.peopleFilters } };
        }
        return { people: { keywords: query } };
    }

    private shouldUseNative(): boolean {
        if (this.provider === 'serpapi') return false;
        return (
            this.provider === 'auto' ||
            this.provider === 'native' ||
            this.provider === 'bing' ||
            this.provider === 'duckduckgo' ||
            this.provider === 'google'
        );
    }

    private async runPaginatedNativeSearch(
        variants: DiscoveryQuery[],
        kind: LinkedInKind,
        found: Set<string>,
        add: UrlAddFn,
        route: ReturnType<typeof routeForKind>,
        maxPages: number,
        isDone: () => boolean,
    ): Promise<boolean> {
        const engines = resolveEngines(kind, this.provider);
        let rateLimited = false;

        for (const q of variants) {
            if (isDone()) return rateLimited;
            for (const engine of engines) {
                let stalePages = 0;
                for (let page = 0; page < maxPages && !isDone(); page += 1) {
                    await rateLimitPause(route.minGapMs);
                    const ctx = { getProxyUrl: this.getProxyUrl, log: this.log, timeoutMs: route.timeoutMs };
                    const before = found.size;
                    try {
                        const r = await runNativeEngine(engine, ctx, q.text, kind, page);
                        if (r.blocked || r.status === 429) return true;
                        if (r.urls.length) await add(r.urls, `${engine}:${q.source}:p${page}`);
                        if (isDone()) return rateLimited;
                        stalePages = found.size === before ? stalePages + 1 : 0;
                        if (stalePages >= 2) break;
                    } catch {
                        return true;
                    }
                }
            }
        }
        return rateLimited;
    }

    private async runPaginatedDdgs(
        variants: DiscoveryQuery[],
        kind: LinkedInKind,
        limit: number,
        found: Set<string>,
        add: UrlAddFn,
        route: ReturnType<typeof routeForKind>,
        backend: string,
        pages: number,
        isDone: () => boolean,
    ): Promise<void> {
        for (const q of variants) {
            if (isDone()) return;
            const remaining = limit - found.size;
            const adaptivePages = Math.min(pages, Math.max(1, Math.ceil(remaining / 12)));
            await rateLimitPause(this.ddgsOnlyMode ? route.minGapMs * 2 : route.minGapMs);
            const { urls } = await searchViaDdgs({
                query: q.text,
                kind,
                proxyUrl: await this.getProxyUrl?.(),
                backend,
                maxResults: Math.min(50, remaining + 5),
                pages: adaptivePages,
                timeoutMs: Math.min(90_000, 20_000 + adaptivePages * 8_000),
                log: this.log,
            });
            await add(urls, `ddgs:${backend.split(',')[0]}:${q.source}`);
        }
    }

    private async serpApiFallback(siteQuery: string, limit: number): Promise<string[]> {
        if (!this.serpApiKey) return [];
        const fullQuery = siteQuery.includes('site:') ? siteQuery : `site:linkedin.com/in ${siteQuery}`;
        try {
            const response = await gotScraping({
                url: 'https://serpapi.com/search.json',
                searchParams: {
                    engine: 'google',
                    q: fullQuery,
                    num: String(Math.min(limit + 5, 100)),
                    api_key: this.serpApiKey,
                },
                responseType: 'json',
                throwHttpErrors: false,
                timeout: { request: 15_000 },
            });
            const body = response.body as { organic_results?: { link?: string }[] };
            const { extractLinkedInUrls } = await import('./extract.js');
            return extractLinkedInUrls(
                (body.organic_results ?? []).map((r) => r.link ?? '').join('\n'),
                'in',
            ).slice(0, limit);
        } catch (error) {
            this.log?.('Search temporarily unavailable — continuing…');
            return [];
        }
    }
}

export class SerpClient {
    private readonly engine: DiscoveryEngine;

    constructor(
        options: Omit<DiscoveryOptions, 'linkedInClient' | 'location'> & {
            apiKey?: string;
            linkedInClient?: LinkedInClient;
            location?: string;
        },
    ) {
        this.engine = new DiscoveryEngine({
            provider: options.provider,
            serpApiKey: options.apiKey ?? options.serpApiKey,
            getProxyUrl: options.getProxyUrl,
            linkedInClient: options.linkedInClient,
            location: options.location,
            log: options.log,
        });
    }

    discover(query: string, _kind: LinkedInKind, limit: number, options?: DiscoverOptions): Promise<string[]> {
        return this.engine.discover(query, limit, options);
    }

    discoverDetailed(
        query: string,
        kind: LinkedInKind,
        limit: number,
        options?: DiscoverOptions,
    ): Promise<DiscoveryResult> {
        return this.engine.discoverDetailed(query, kind, limit, options);
    }
}