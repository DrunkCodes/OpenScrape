import * as cheerio from 'cheerio';
import { ProxyAgent, request } from 'undici';
import type { GreenhouseBoardJob } from '../types.js';
import { LogMessages } from './actorLog.js';
import { safeLog } from './safeLog.js';

const BOARDS_HOST = 'boards.greenhouse.io';
const BASE_URL = `https://${BOARDS_HOST}`;

export class GreenhouseClientError extends Error {
    constructor(
        message: string,
        public readonly url: string,
        public readonly statusCode?: number,
        public readonly retryable = false,
    ) {
        super(message);
        this.name = 'GreenhouseClientError';
    }
}

export interface GreenhouseClientOptions {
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

function toIso(raw: string | null | undefined): string | null {
    if (!raw) return null;
    const d = new Date(raw.trim());
    if (Number.isNaN(d.getTime())) return null;
    return d.toISOString();
}

function namesOf(list: unknown): string[] {
    if (!Array.isArray(list)) return [];
    const out: string[] = [];
    for (const entry of list) {
        if (typeof entry === 'string' && entry.trim()) {
            out.push(entry.trim());
        } else if (entry && typeof entry === 'object' && 'name' in entry) {
            const name = String((entry as { name: unknown }).name ?? '').trim();
            if (name) out.push(name);
        }
    }
    return [...new Set(out)];
}

interface BoardJobPayload {
    id?: number | string;
    title?: string;
    company_name?: string;
    absolute_url?: string;
    location?: { name?: string } | string;
    departments?: unknown;
    offices?: unknown;
    metadata?: unknown;
    first_published?: string;
    updated_at?: string;
    content?: string;
}

function locationName(location: BoardJobPayload['location']): string | null {
    if (!location) return null;
    if (typeof location === 'string') return location.trim() || null;
    return location.name?.trim() || null;
}

function metadataText(metadata: unknown): string {
    if (!Array.isArray(metadata)) return '';
    return metadata
        .map((m) => {
            if (m && typeof m === 'object') {
                const rec = m as Record<string, unknown>;
                return [rec.name, rec.value].filter((v) => v !== null && v !== undefined && String(v).trim()).join(' ');
            }
            return '';
        })
        .join(' ');
}

function mapJobPayload(boardToken: string, payload: BoardJobPayload): GreenhouseBoardJob | null {
    const id = payload.id === undefined || payload.id === null ? '' : String(payload.id).trim();
    if (!id) return null;
    const title = payload.title?.trim() || null;
    const company = payload.company_name?.trim() || null;
    const location = locationName(payload.location);
    const departments = namesOf(payload.departments);
    const offices = namesOf(payload.offices);
    const jobUrl = `${BASE_URL}/${boardToken}/jobs/${id}`;
    const absoluteUrl = payload.absolute_url?.trim() || null;
    const contentHtml = payload.content?.trim() || null;
    return {
        jobId: id,
        boardToken,
        title,
        company,
        location,
        departments,
        offices,
        jobUrl,
        applyUrl: absoluteUrl ?? `${jobUrl}#app`,
        descriptionHtml: contentHtml ? decodeEntities(contentHtml) : null,
        descriptionText: contentHtml ? htmlToText(contentHtml) : null,
        postedAt: toIso(payload.first_published),
        updatedAt: toIso(payload.updated_at),
    };
}

/** Split "token/id", "token:id" and full board URLs into parts. */
export function parseBoardJobUrl(raw: string): { boardToken: string; jobId: string } | null {
    const trimmed = raw.trim();
    if (!trimmed) return null;

    const short = trimmed.match(/^([a-z0-9][a-z0-9_-]{1,80})[:/](\d{3,12})$/i);
    if (short) return { boardToken: short[1].toLowerCase(), jobId: short[2] };

    let url: URL;
    try {
        url = new URL(trimmed.startsWith('http') ? trimmed : `https://${trimmed}`);
    } catch {
        return null;
    }
    const host = url.hostname.toLowerCase();
    const ghJid = url.searchParams.get('gh_jid') ?? url.searchParams.get('ghjid');
    if (host.includes('greenhouse.io')) {
        const parts = url.pathname.split('/').filter(Boolean);
        // boards.greenhouse.io/<token>/jobs/<id>
        if (parts.length >= 3 && parts[1].toLowerCase() === 'jobs' && /^\d{3,12}$/.test(parts[2])) {
            return { boardToken: parts[0].toLowerCase(), jobId: parts[2] };
        }
        // boards-api.greenhouse.io/v1/boards/<token>/jobs/<id>
        const boardsIdx = parts.findIndex((p) => p.toLowerCase() === 'boards');
        if (boardsIdx >= 0 && parts[boardsIdx + 1] && parts[boardsIdx + 2]?.toLowerCase() === 'jobs') {
            const token = parts[boardsIdx + 1].toLowerCase();
            const id = parts[boardsIdx + 3] ?? ghJid;
            if (id && /^\d{3,12}$/.test(id)) return { boardToken: token, jobId: id };
        }
        if (ghJid && /^\d{3,12}$/.test(ghJid) && parts.length >= 1) {
            return { boardToken: parts[0].toLowerCase(), jobId: ghJid };
        }
        return null;
    }
    // Career-site links carrying gh_jid (e.g. careers.example.com/...?gh_jid=123) —
    // the board token cannot be derived, so these are unsupported here.
    void ghJid;
    return null;
}

export function isGreenhouseJobUrl(raw: string): boolean {
    const trimmed = raw.trim();
    if (/^[a-z0-9][a-z0-9_-]{1,80}[:/]\d{3,12}$/i.test(trimmed)) return true;
    try {
        const url = new URL(trimmed.startsWith('http') ? trimmed : `https://${trimmed}`);
        return url.hostname.toLowerCase().includes('greenhouse.io');
    } catch {
        return false;
    }
}

export class GreenhouseClient {
    private readonly getProxyUrl?: () => Promise<string | undefined>;
    private readonly maxRetries: number;
    private readonly log?: (message: string) => void;
    private warmed = false;

    constructor(options: GreenhouseClientOptions = {}) {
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
                        'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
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
                    throw new GreenhouseClientError('Board or job not found', url, status, false);
                }
                if (status >= 400) {
                    throw new GreenhouseClientError('Temporary service issue', url, status, status >= 500);
                }
                try {
                    return JSON.parse(body) as unknown;
                } catch {
                    throw new GreenhouseClientError('Temporary service issue', url, status, true);
                }
            } catch (error) {
                if (error instanceof GreenhouseClientError && !error.retryable) throw error;
                if (attempt >= this.maxRetries) {
                    throw new GreenhouseClientError(safeLog(error instanceof Error ? error.message : String(error)), url);
                }
                await sleep(800 * attempt);
            } finally {
                await dispatcher?.close().catch(() => undefined);
            }
        }
        throw new GreenhouseClientError('Connection unavailable — please try again', url);
    }

    async fetchBoardName(boardToken: string): Promise<string | null> {
        try {
            const data = (await this.getJson(`https://boards-api.greenhouse.io/v1/boards/${boardToken}`)) as { name?: string };
            return data?.name?.trim() || null;
        } catch {
            return null;
        }
    }

    async fetchBoardJobs(boardToken: string): Promise<GreenhouseBoardJob[]> {
        const url = `https://boards-api.greenhouse.io/v1/boards/${boardToken}/jobs`;
        const data = (await this.getJson(url)) as { jobs?: BoardJobPayload[] };
        const jobs = Array.isArray(data?.jobs) ? data.jobs : [];
        const mapped: GreenhouseBoardJob[] = [];
        for (const payload of jobs) {
            try {
                const job = mapJobPayload(boardToken, payload);
                if (job) mapped.push(job);
            } catch {
                /* skip malformed rows, keep the rest */
            }
        }
        return mapped;
    }

    async fetchJobDetail(boardToken: string, jobId: string): Promise<GreenhouseBoardJob | null> {
        const url = `https://boards-api.greenhouse.io/v1/boards/${boardToken}/jobs/${jobId}`;
        let data: BoardJobPayload;
        try {
            data = (await this.getJson(url)) as BoardJobPayload;
        } catch {
            return null;
        }
        try {
            return mapJobPayload(boardToken, data);
        } catch {
            return null;
        }
    }

    /** Free-text haystack used for keyword matching on list cards. */
    static haystack(job: GreenhouseBoardJob): string {
        return [job.title, job.company, job.location, ...job.departments, ...job.offices, job.descriptionText, metadataText(null)]
            .filter(Boolean)
            .join(' ');
    }
}

export function getBaseUrl(): string {
    return BASE_URL;
}
