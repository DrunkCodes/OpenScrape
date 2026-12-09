import { gotScraping } from 'got-scraping';
import type { RemoteOkApiJob } from '../types.js';
import { LogMessages } from './actorLog.js';
import { getBaseUrl } from './url.js';

const API_URL = `${getBaseUrl()}/api`;

export class RemoteOkApiError extends Error {
    constructor(
        message: string,
        public readonly url: string,
        public readonly statusCode?: number,
        public readonly retryable = false,
    ) {
        super(message);
        this.name = 'RemoteOkApiError';
    }
}

export interface RemoteOkClientOptions {
    getProxyUrl?: () => Promise<string | undefined>;
    maxRetries?: number;
    log?: (message: string) => void;
}

interface ApiMeta {
    last_updated?: number;
    legal?: string;
}

async function sleep(ms: number): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, ms));
}

export class RemoteOkClient {
    private readonly getProxyUrl?: () => Promise<string | undefined>;
    private readonly maxRetries: number;
    private readonly log?: (message: string) => void;

    constructor(options: RemoteOkClientOptions = {}) {
        this.getProxyUrl = options.getProxyUrl;
        this.maxRetries = options.maxRetries ?? 3;
        this.log = options.log;
    }

    private async request<T = string>(opts: {
        url: string;
        method?: string;
        responseType?: 'text' | 'json';
        accept?: string;
    }): Promise<{ statusCode: number; body: T }> {
        for (let attempt = 1; attempt <= this.maxRetries; attempt += 1) {
            const proxyUrl = await this.getProxyUrl?.();
            try {
                const response = await gotScraping({
                    url: opts.url,
                    method: opts.method ?? 'GET',
                    proxyUrl,
                    headers: {
                        accept: opts.accept ?? 'application/json',
                        'accept-language': 'en-US,en;q=0.9',
                        referer: `${getBaseUrl()}/`,
                    },
                    responseType: opts.responseType ?? 'text',
                    timeout: { request: 45_000 },
                    throwHttpErrors: false,
                    http2: false,
                    headerGeneratorOptions: {
                        browsers: [{ name: 'chrome', minVersion: 120 }],
                        devices: ['desktop'],
                        locales: ['en-US'],
                        operatingSystems: ['windows'],
                    },
                });

                const status = response.statusCode ?? 0;
                if (status === 429 || status === 503) {
                    this.log?.(LogMessages.requestRetry);
                    await sleep(900 * attempt + Math.floor(Math.random() * 400));
                    continue;
                }

                if (status >= 400) {
                    throw new RemoteOkApiError('Temporary service issue', opts.url, status, status >= 500);
                }

                return { statusCode: status, body: response.body as T };
            } catch (error) {
                if (error instanceof RemoteOkApiError && !error.retryable) throw error;
                if (attempt >= this.maxRetries) throw error;
                await sleep(800 * attempt);
            }
        }

        throw new RemoteOkApiError('Connection unavailable — please try again', opts.url);
    }

    private buildApiUrl(tags?: string[]): string {
        if (!tags?.length) return API_URL;
        const normalized = tags.map((tag) => tag.trim().toLowerCase()).filter(Boolean);
        if (!normalized.length) return API_URL;
        if (normalized.length === 1) return `${API_URL}?tag=${encodeURIComponent(normalized[0])}`;
        return `${API_URL}?tags=${encodeURIComponent(normalized.join(','))}`;
    }

    async fetchJobs(tags?: string[]): Promise<{ meta: ApiMeta | null; jobs: RemoteOkApiJob[] }> {
        const url = this.buildApiUrl(tags);
        const res = await this.request<RemoteOkApiJob[]>({
            url,
            responseType: 'json',
            accept: 'application/json',
        });

        const rows = Array.isArray(res.body) ? res.body : [];
        const meta = rows[0] && 'legal' in rows[0] ? (rows[0] as ApiMeta) : null;
        const jobs = rows.filter((row): row is RemoteOkApiJob => Boolean(row?.id && row?.position));

        return { meta, jobs };
    }

    async fetchJobPage(jobUrl: string): Promise<string> {
        const url = jobUrl.startsWith('http') ? jobUrl : `${getBaseUrl()}${jobUrl}`;
        const res = await this.request<string>({
            url,
            responseType: 'text',
            accept: 'text/html,application/xhtml+xml',
        });
        return res.body;
    }
}