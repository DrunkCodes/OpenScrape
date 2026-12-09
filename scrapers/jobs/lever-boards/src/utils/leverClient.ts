import * as cheerio from 'cheerio';
import { ProxyAgent, request } from 'undici';
import type { LeverBoardJob } from '../types.js';
import { LogMessages } from './actorLog.js';
import { safeLog } from './safeLog.js';

const BOARDS_HOST = 'jobs.lever.co';
const BASE_URL = `https://${BOARDS_HOST}`;
const DATA_HOSTS = ['https://api.lever.co', 'https://api.eu.lever.co'];

export class LeverClientError extends Error {
    constructor(
        message: string,
        public readonly url: string,
        public readonly statusCode?: number,
        public readonly retryable = false,
    ) {
        super(message);
        this.name = 'LeverClientError';
    }
}

export interface LeverClientOptions {
    getProxyUrl?: () => Promise<string | undefined>;
    maxRetries?: number;
    log?: (message: string) => void;
}

async function sleep(ms: number): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, ms));
}

function decodeEntities(value: string): string {
    return value
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&#x27;/g, "'")
        .trim();
}

function htmlToText(html: string | null | undefined): string | null {
    if (!html?.trim()) return null;
    const $ = cheerio.load(decodeEntities(html));
    $('script, style').remove();
    const text = $.root().text().replace(/\s+/g, ' ').trim();
    return text || null;
}

function toIsoFromMs(raw: unknown): string | null {
    if (typeof raw !== 'number' || !Number.isFinite(raw)) return null;
    const d = new Date(raw);
    if (Number.isNaN(d.getTime())) return null;
    return d.toISOString();
}

function cleanStr(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    return trimmed || null;
}

function cleanStrList(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    const out: string[] = [];
    for (const entry of value) {
        if (typeof entry === 'string' && entry.trim()) out.push(entry.trim());
    }
    return [...new Set(out)];
}

interface LeverPostingPayload {
    id?: string;
    text?: string;
    hostedUrl?: string;
    applyUrl?: string;
    categories?: {
        commitment?: string;
        department?: string;
        location?: string;
        team?: string;
        allLocations?: unknown;
    };
    country?: string;
    workplaceType?: string;
    createdAt?: number;
    description?: string;
    descriptionPlain?: string;
    descriptionBody?: string;
    descriptionBodyPlain?: string;
    opening?: string;
    openingPlain?: string;
    lists?: unknown;
}

function boardBaseUrl(companySlug: string, region: 'us' | 'eu'): string {
    return region === 'eu' ? `https://jobs.eu.lever.co/${companySlug}` : `${BASE_URL}/${companySlug}`;
}

function mapPostingPayload(
    companySlug: string,
    payload: LeverPostingPayload,
    region: 'us' | 'eu' = 'us',
): LeverBoardJob | null {
    const id = cleanStr(payload.id);
    if (!id) return null;
    const title = cleanStr(payload.text);
    const hostedUrl = cleanStr(payload.hostedUrl) ?? `${boardBaseUrl(companySlug, region)}/${id}`;
    const applyUrl = cleanStr(payload.applyUrl) ?? `${hostedUrl}/apply`;
    const categories = payload.categories ?? {};
    const location = cleanStr(categories.location);
    const descriptionHtml =
        cleanStr(payload.descriptionBody) ?? cleanStr(payload.description) ?? null;
    const descriptionText =
        cleanStr(payload.descriptionBodyPlain) ??
        cleanStr(payload.descriptionPlain) ??
        (descriptionHtml ? htmlToText(descriptionHtml) : null);
    return {
        jobId: id,
        companySlug,
        title,
        company: null,
        location,
        allLocations: cleanStrList(categories.allLocations),
        department: cleanStr(categories.department),
        team: cleanStr(categories.team),
        commitment: cleanStr(categories.commitment),
        workplaceType: cleanStr(payload.workplaceType)?.toLowerCase() ?? null,
        country: cleanStr(payload.country),
        jobUrl: hostedUrl,
        applyUrl,
        descriptionHtml: descriptionHtml ? decodeEntities(descriptionHtml) : null,
        descriptionText,
        postedAt: toIsoFromMs(payload.createdAt),
    };
}

/** Split "slug/id", "slug:id" and full board URLs into parts. */
export function parseBoardJobUrl(raw: string): { companySlug: string; jobId: string } | null {
    const trimmed = raw.trim();
    if (!trimmed) return null;

    const short = trimmed.match(
        /^([a-z0-9][a-z0-9_-]{1,80})[:/]([a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/i,
    );
    if (short) return { companySlug: short[1].toLowerCase(), jobId: short[2] };

    let url: URL;
    try {
        url = new URL(trimmed.startsWith('http') ? trimmed : `https://${trimmed}`);
    } catch {
        return null;
    }
    const host = url.hostname.toLowerCase();
    if (host.includes('lever.co')) {
        const parts = url.pathname.split('/').filter(Boolean);
        // jobs.lever.co/<slug>/<uuid>[/apply]
        if (
            parts.length >= 2 &&
            /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(parts[1])
        ) {
            return { companySlug: parts[0].toLowerCase(), jobId: parts[1] };
        }
        // api.lever.co/v0/postings/<slug>/<uuid>
        const postingsIdx = parts.findIndex((p) => p.toLowerCase() === 'postings');
        if (postingsIdx >= 0 && parts[postingsIdx + 1] && parts[postingsIdx + 2]) {
            return { companySlug: parts[postingsIdx + 1].toLowerCase(), jobId: parts[postingsIdx + 2] };
        }
        return null;
    }
    return null;
}

export function isLeverJobUrl(raw: string): boolean {
    const trimmed = raw.trim();
    if (
        /^[a-z0-9][a-z0-9_-]{1,80}[:/][a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(
            trimmed,
        )
    ) {
        return true;
    }
    try {
        const url = new URL(trimmed.startsWith('http') ? trimmed : `https://${trimmed}`);
        return url.hostname.toLowerCase().includes('lever.co');
    } catch {
        return false;
    }
}

export class LeverClient {
    private readonly getProxyUrl?: () => Promise<string | undefined>;
    private readonly maxRetries: number;
    private readonly log?: (message: string) => void;
    private warmed = false;

    constructor(options: LeverClientOptions = {}) {
        this.getProxyUrl = options.getProxyUrl;
        this.maxRetries = options.maxRetries ?? 3;
        this.log = options.log;
    }

    async warmUp(): Promise<void> {
        if (this.warmed) return;
        this.warmed = true;
    }

    private async dispatcher(): Promise<ProxyAgent | undefined> {
        try {
            const proxyUrl = await this.getProxyUrl?.();
            if (!proxyUrl) return undefined;
            return new ProxyAgent(proxyUrl);
        } catch {
            return undefined;
        }
    }

    private async getJson(url: string): Promise<unknown> {
        for (let attempt = 1; attempt <= this.maxRetries; attempt += 1) {
            const dispatcher = await this.dispatcher();
            try {
                const res = await request(url, {
                    method: 'GET',
                    dispatcher,
                    headers: {
                        accept: 'application/json',
                        'accept-language': 'en-US,en;q=0.9',
                        'user-agent':
                            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
                        referer: `${BASE_URL}/`,
                    },
                    headersTimeout: 30_000,
                    bodyTimeout: 30_000,
                });
                const body = await res.body.text();
                const status = res.statusCode ?? 0;
                if (status === 429 || status === 503 || status === 403) {
                    this.log?.(LogMessages.requestRetry);
                    await sleep(900 * attempt + Math.floor(Math.random() * 400));
                    continue;
                }
                if (status === 404) {
                    throw new LeverClientError('Board or job not found', url, status, false);
                }
                if (status >= 400) {
                    throw new LeverClientError('Temporary service issue', url, status, status >= 500);
                }
                try {
                    return JSON.parse(body) as unknown;
                } catch {
                    throw new LeverClientError('Temporary service issue', url, status, true);
                }
            } catch (error) {
                if (error instanceof LeverClientError && !error.retryable) throw error;
                if (attempt >= this.maxRetries) {
                    throw new LeverClientError(
                        safeLog(error instanceof Error ? error.message : String(error)),
                        url,
                    );
                }
                await sleep(800 * attempt);
            } finally {
                await dispatcher?.close().catch(() => undefined);
            }
        }
        throw new LeverClientError('Connection unavailable — please try again', url);
    }

    /** Company display name from the board page (one lightweight page per company). */
    async fetchCompanyName(companySlug: string): Promise<string | null> {
        for (const host of [`https://jobs.lever.co`, `https://jobs.eu.lever.co`]) {
            for (let attempt = 1; attempt <= 2; attempt += 1) {
                const dispatcher = await this.dispatcher();
                try {
                    const res = await request(`${host}/${companySlug}`, {
                        method: 'GET',
                        dispatcher,
                        headers: {
                            accept: 'text/html',
                            'accept-language': 'en-US,en;q=0.9',
                            'user-agent':
                                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
                        },
                        headersTimeout: 30_000,
                        bodyTimeout: 30_000,
                    });
                    const body = await res.body.text();
                    if ((res.statusCode ?? 0) >= 400) break;
                    const $ = cheerio.load(body);
                    const title = cleanStr($('title').first().text());
                    if (title) return title;
                    break;
                } catch {
                    await sleep(500 * attempt);
                } finally {
                    await dispatcher?.close().catch(() => undefined);
                }
            }
        }
        return null;
    }

    async fetchCompanyJobs(companySlug: string): Promise<LeverBoardJob[]> {
        let lastNotFound: LeverClientError | null = null;
        for (const host of DATA_HOSTS) {
            const region: 'us' | 'eu' = host.includes('.eu.') ? 'eu' : 'us';
            const url = `${host}/v0/postings/${companySlug}?mode=json`;
            let data: unknown;
            try {
                data = await this.getJson(url);
            } catch (error) {
                if (
                    error instanceof LeverClientError &&
                    error.statusCode === 404 &&
                    region === 'us'
                ) {
                    lastNotFound = error;
                    continue;
                }
                throw error;
            }
            const postings = Array.isArray(data) ? data : [];
            const mapped: LeverBoardJob[] = [];
            for (const payload of postings) {
                try {
                    const job = mapPostingPayload(
                        companySlug,
                        payload as LeverPostingPayload,
                        region,
                    );
                    if (job) mapped.push(job);
                } catch {
                    /* skip malformed rows, keep the rest */
                }
            }
            // US boards answer 200 with an empty list for EU-hosted companies —
            // fall through to the next region before concluding the board is empty.
            if (!mapped.length && region === 'us') continue;
            return mapped;
        }
        throw lastNotFound ?? new LeverClientError('Board or job not found', companySlug, 404, false);
    }

    async fetchJobDetail(companySlug: string, jobId: string): Promise<LeverBoardJob | null> {
        for (const host of DATA_HOSTS) {
            const region: 'us' | 'eu' = host.includes('.eu.') ? 'eu' : 'us';
            const url = `${host}/v0/postings/${companySlug}/${jobId}`;
            let data: LeverPostingPayload;
            try {
                data = (await this.getJson(url)) as LeverPostingPayload;
            } catch (error) {
                if (
                    error instanceof LeverClientError &&
                    error.statusCode === 404 &&
                    region === 'us'
                ) {
                    continue;
                }
                return null;
            }
            try {
                return mapPostingPayload(companySlug, data, region);
            } catch {
                return null;
            }
        }
        return null;
    }

    /** Free-text haystack used for keyword matching on list cards. */
    static haystack(job: LeverBoardJob): string {
        return [
            job.title,
            job.company,
            job.location,
            job.department,
            job.team,
            job.commitment,
            job.descriptionText,
        ]
            .filter(Boolean)
            .join(' ');
    }
}

export function getBaseUrl(): string {
    return BASE_URL;
}
