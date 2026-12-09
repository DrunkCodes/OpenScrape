import { createHash } from 'node:crypto';
import { gotScraping } from 'got-scraping';
import type {
    AppJobResult,
    JobDatePosted,
    JobExperienceLevel,
    JobRemote,
    JobType,
    McpJobResult,
    McpSearchContent,
    SearchPageResult,
    SearchRequest,
} from '../types.js';
import { LogMessages } from './actorLog.js';
import { MCP_SEARCH_TOOL, normalizeMcpSearchArgs, resolveMcpToolName } from './mcpNormalize.js';

const MCP_URL = 'https://api.ziprecruiter.com/mcp';

const DATE_MINUTES: Record<JobDatePosted, number | null> = {
    any: null,
    month: 30 * 1440,
    week: 7 * 1440,
    '3days': 3 * 1440,
    day: 1440,
};

const JOB_TYPE_MAP: Record<JobType, string> = {
    full_time: 'FULL_TIME',
    part_time: 'PART_TIME',
    contract: 'CONTRACT',
    temporary: 'TEMPORARY',
    internship: 'INTERNSHIP',
};

const REMOTE_MAP: Record<JobRemote, string> = {
    onsite: 'PHYSICAL',
    remote: 'REMOTE',
    hybrid: 'HYBRID',
};

const EXPERIENCE_MAP: Record<JobExperienceLevel, string> = {
    internship: 'NO_EXPERIENCE',
    entry: 'JUNIOR',
    associate: 'JUNIOR',
    mid_senior: 'MID',
    director: 'SENIOR',
    executive: 'SENIOR',
};

export class ZipRecruiterApiError extends Error {
    constructor(
        message: string,
        public readonly url: string,
        public readonly statusCode?: number,
        public readonly retryable = false,
    ) {
        super(message);
        this.name = 'ZipRecruiterApiError';
    }
}

export interface ZipRecruiterClientOptions {
    country?: string;
    getProxyUrl?: () => Promise<string | undefined>;
    maxRetries?: number;
    log?: (message: string) => void;
}

async function sleep(ms: number): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, ms));
}

function countryCode(country: string): string {
    const c = country.trim().toLowerCase();
    if (c === 'uk' || c === 'gb') return 'GB';
    if (c === 'ca') return 'CA';
    return 'US';
}

function listingKeyFromRedirect(url: string): string {
    const uuid = url.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
    if (uuid) return uuid[0].toLowerCase();
    return createHash('sha256').update(url).digest('hex').slice(0, 24);
}

function parseLocationParts(location: string): { city: string | null; state: string | null; country: string | null } {
    const parts = location.split(',').map((p) => p.trim()).filter(Boolean);
    if (!parts.length) return { city: null, state: null, country: null };
    if (parts.length === 1) return { city: parts[0], state: null, country: null };
    return { city: parts[0], state: parts[1], country: parts[2] ?? null };
}

function parseEmploymentType(jobType: string | null): string | null {
    if (!jobType) return null;
    const head = jobType.split('·')[0]?.trim() ?? jobType;
    return head.replace(/-/g, '_').toLowerCase().replace(/\s+/g, '_');
}

function workplaceFromMcp(job: McpJobResult): string | null {
    if (job.is_remote) {
        const lower = (job.job_type ?? '').toLowerCase();
        if (lower.includes('hybrid')) return 'Hybrid';
        if (lower.includes('remote optional')) return 'Remote optional';
        return 'Remote';
    }
    const lower = (job.job_type ?? '').toLowerCase();
    if (lower.includes('hybrid')) return 'Hybrid';
    if (lower.includes('on-site') || lower.includes('onsite')) return 'On-site';
    return null;
}

export function mcpJobToAppResult(job: McpJobResult): AppJobResult {
    const { city, state, country } = parseLocationParts(job.location);
    const listingKey = listingKeyFromRedirect(job.job_redirect_url);

    const snippet = [job.job_type, job.benefits].filter(Boolean).join(' · ');

    return {
        listing_key: listingKey,
        name: job.title,
        hiring_company: {
            name: job.company,
            logo_url: job.company_logo ?? undefined,
        },
        job_city: city ?? undefined,
        job_state: state ?? undefined,
        job_country: country ?? undefined,
        employment_type: parseEmploymentType(job.job_type) ?? undefined,
        compensation_min: job.salary?.min_annual ?? undefined,
        compensation_max: job.salary?.max_annual ?? undefined,
        compensation_interval: 'annual',
        compensation_currency: 'USD',
        remote_type: workplaceFromMcp(job) ?? undefined,
        url: job.job_redirect_url,
        apply_url: job.job_redirect_url,
        snippet: snippet || undefined,
        job_age: job.days_ago ?? undefined,
        is_remote: job.is_remote,
        benefits: job.benefits ?? undefined,
        raw_mcp: job,
    };
}

function buildMcpArguments(request: SearchRequest, country: string): Record<string, unknown> {
    const skills: string[] = [...(request.skills ?? [])];
    if (request.company && !skills.some((s) => s.toLowerCase() === request.company!.toLowerCase())) {
        skills.push(request.company);
    }

    const minutes = request.daysAgo !== null ? Math.max(request.daysAgo * 1440, 1440) : undefined;

    const locationTypes: string[] = [];
    if (request.jobRemote.length && request.jobRemote.length < 3) {
        locationTypes.push(...request.jobRemote.map((r) => REMOTE_MAP[r]));
    } else if (request.remoteOnly) {
        locationTypes.push('REMOTE');
    }

    const employmentTypes =
        request.jobTypes.length && request.jobTypes.length < 5
            ? request.jobTypes.map((t) => JOB_TYPE_MAP[t] ?? t.toUpperCase())
            : undefined;

    const seniorityClasses =
        request.experienceLevels.length && request.experienceLevels.length < 6
            ? [...new Set(request.experienceLevels.map((l) => EXPERIENCE_MAP[l]))]
            : undefined;

    return normalizeMcpSearchArgs({
        job_role: request.search || undefined,
        location: request.location || 'United States',
        radius_miles: request.radiusMiles > 0 ? request.radiusMiles : undefined,
        country_admin_code: request.location ? countryCode(country) : undefined,
        max_posted_minutes_ago: minutes,
        salary_min: request.salaryMin ?? undefined,
        salary_max: request.salaryMax ?? undefined,
        location_types: locationTypes.length ? locationTypes : undefined,
        employment_types: employmentTypes,
        seniority_classes: seniorityClasses,
        skills: skills.length ? skills : undefined,
    });
}

function parseMcpResponse(body: string): McpSearchContent {
    const parsed = JSON.parse(body) as {
        result?: { content?: Array<{ text?: string }> };
        error?: { message?: string };
    };

    if (parsed.error) {
        throw new ZipRecruiterApiError(parsed.error.message ?? 'Search request failed', MCP_URL, 400, false);
    }

    const text = parsed.result?.content?.[0]?.text;
    if (!text) {
        throw new ZipRecruiterApiError('Empty response from ZipRecruiter', MCP_URL, 502, true);
    }

    const payload = JSON.parse(text) as { structuredContent?: McpSearchContent } & McpSearchContent;
    return payload.structuredContent ?? payload;
}

export class ZipRecruiterClient {
    private readonly country: string;
    private readonly getProxyUrl?: () => Promise<string | undefined>;
    private readonly maxRetries: number;
    private readonly log?: (message: string) => void;
    private initialized = false;

    constructor(options: ZipRecruiterClientOptions = {}) {
        this.country = (options.country ?? 'us').trim().toLowerCase() || 'us';
        this.getProxyUrl = options.getProxyUrl;
        this.maxRetries = options.maxRetries ?? 5;
        this.log = options.log;
    }

    private async mcpRequest(method: string, params: Record<string, unknown> = {}): Promise<string> {
        for (let attempt = 1; attempt <= this.maxRetries; attempt += 1) {
            const proxyUrl = await this.getProxyUrl?.();
            try {
                const response = await gotScraping({
                    url: MCP_URL,
                    method: 'POST',
                    proxyUrl,
                    headers: {
                        accept: 'application/json, text/event-stream',
                        'content-type': 'application/json',
                    },
                    json: { jsonrpc: '2.0', method, params, id: attempt },
                    responseType: 'text',
                    timeout: { request: 60_000 },
                    throwHttpErrors: false,
                    http2: false,
                    retry: { limit: 0 },
                });

                const status = response.statusCode ?? 0;
                const body = String(response.body ?? '');

                if (status === 429 || status === 503 || status === 502) {
                    this.log?.(LogMessages.requestRetry);
                    await sleep(900 * attempt + Math.floor(Math.random() * 400));
                    continue;
                }

                if (status >= 400) {
                    throw new ZipRecruiterApiError(`Search request failed (HTTP ${status})`, MCP_URL, status, status >= 500);
                }

                return body;
            } catch (error) {
                if (error instanceof ZipRecruiterApiError && !error.retryable) throw error;
                if (attempt >= this.maxRetries) throw error;
                await sleep(1000 * attempt);
            }
        }

        throw new ZipRecruiterApiError('Search request failed after retries', MCP_URL, undefined, true);
    }

    private async ensureInitialized(): Promise<void> {
        if (this.initialized) return;
        await this.mcpRequest('initialize', {
            protocolVersion: '2024-11-05',
            capabilities: {},
            clientInfo: { name: 'ziprecruiter-job-scraper', version: '1.0.0' },
        });
        await this.mcpRequest('notifications/initialized', {});
        this.initialized = true;
    }

    daysForFilter(datePosted: JobDatePosted): number | null {
        const minutes = DATE_MINUTES[datePosted];
        if (minutes === null) return null;
        return Math.ceil(minutes / 1440);
    }

    async searchJobsPage(request: SearchRequest): Promise<SearchPageResult> {
        await this.ensureInitialized();

        const offset = request.continueFrom?.startsWith('offset:')
            ? Number(request.continueFrom.split(':')[1]) || 0
            : 0;

        const args = buildMcpArguments(request, this.country);
        args.offset = offset;

        const toolName = resolveMcpToolName(MCP_SEARCH_TOOL);
        const body = await this.mcpRequest('tools/call', {
            name: toolName,
            arguments: args,
        });

        const content = parseMcpResponse(body);
        const status = content.status ?? 'OK';

        if (status === 'ERROR') {
            throw new ZipRecruiterApiError(content.errorMessage ?? 'Search failed', MCP_URL, 400, false);
        }

        const results = content.results ?? [];
        const meta = content.meta;
        const jobs = results.map((job) => mcpJobToAppResult(job));

        const nextOffset = meta ? meta.offset + meta.count : offset + jobs.length;
        const total = meta?.total ?? null;
        const hasMore = jobs.length > 0 && total !== null && nextOffset < total;

        return {
            jobs,
            continueToken: hasMore ? `offset:${nextOffset}` : null,
            totalJobsCount: total,
            source: 'mcp',
        };
    }

    async fetchJobByListingKey(listingKey: string): Promise<AppJobResult | null> {
        const attempts: SearchRequest[] = [
            {
                search: listingKey,
                location: 'United States',
                radiusMiles: 0,
                daysAgo: null,
                jobTypes: [],
                jobRemote: [],
                experienceLevels: [],
                salaryMin: null,
                salaryMax: null,
                skills: undefined,
                remoteOnly: false,
                easyApply: false,
                sort: 'relevance',
            },
        ];

        for (const req of attempts) {
            try {
                const page = await this.searchJobsPage(req);
                const match = page.jobs.find((job) => job.listing_key === listingKey);
                if (match) return match;
            } catch {
                // try next strategy
            }
        }

        return null;
    }
}