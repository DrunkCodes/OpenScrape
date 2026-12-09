import { searchWebUrls, type EngineFetchContext } from './searchEngines.js';

export interface WebSearchOptions {
    getProxyUrl?: () => Promise<string | undefined>;
}

/** Native HTTP web search for contact discovery (no Python/DDGS). */
export class WebSearchClient {
    private readonly getProxyUrl?: () => Promise<string | undefined>;

    constructor(options: WebSearchOptions = {}) {
        this.getProxyUrl = options.getProxyUrl;
    }

    async search(query: string, _maxResults = 12): Promise<{ urls: string[]; ms: number }> {
        const ctx: EngineFetchContext = {
            getProxyUrl: this.getProxyUrl,
            timeoutMs: 10_000,
        };
        return searchWebUrls(ctx, query);
    }
}