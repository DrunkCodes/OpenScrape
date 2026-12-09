import * as cheerio from 'cheerio';
import { ProxyAgent, request } from 'undici';
import type { WwrFeedJob } from '../types.js';
import { LogMessages } from './actorLog.js';
import { safeLog } from './safeLog.js';

const BASE_URL = 'https://weworkremotely.com';

export class WwrClientError extends Error {
    constructor(
        message: string,
        public readonly url: string,
        public readonly statusCode?: number,
        public readonly retryable = false,
    ) {
        super(message);
        this.name = 'WwrClientError';
    }
}

export interface WwrClientOptions {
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
        .trim();
}

function htmlToText(html: string | null | undefined): string | null {
    if (!html?.trim()) return null;
    const $ = cheerio.load(html);
    $('script, style').remove();
    const text = $.root().text().replace(/\s+/g, ' ').trim();
    return text || null;
}

function slugFromJobUrl(url: string): string {
    try {
        const path = new URL(url, BASE_URL).pathname;
        const tail = path.split('/').filter(Boolean).pop() ?? '';
        return decodeURIComponent(tail).toLowerCase();
    } catch {
        return url.trim().toLowerCase();
    }
}

function parseRssDate(raw: string | null): string | null {
    if (!raw) return null;
    const d = new Date(raw.trim());
    if (Number.isNaN(d.getTime())) return null;
    return d.toISOString();
}

function splitTitleCompany(rawTitle: string | null): { company: string | null; title: string | null } {
    if (!rawTitle) return { company: null, title: null };
    const clean = decodeEntities(rawTitle);
    const idx = clean.indexOf(':');
    if (idx > 0 && idx < 80) {
        return {
            company: clean.slice(0, idx).trim() || null,
            title: clean.slice(idx + 1).trim() || clean,
        };
    }
    return { company: null, title: clean || null };
}

function extractCompanyUrlFromDescription(html: string | null): string | null {
    if (!html) return null;
    const m = html.match(/<strong>\s*URL:\s*<\/strong>\s*<a[^>]+href="([^"]+)"/i)
        ?? html.match(/<a[^>]+href="(https?:\/\/[^"]+)"/i);
    return m?.[1]?.trim() ?? null;
}

function parseRss(xml: string, sourceCategory: string | null): WwrFeedJob[] {
    const $ = cheerio.load(xml, { xmlMode: true });
    const jobs: WwrFeedJob[] = [];
    $('item').each((_, el) => {
        const item = $(el);
        const rawTitle = item.find('title').first().text() || null;
        const link = item.find('link').first().text().trim()
            || item.find('guid').first().text().trim()
            || '';
        if (!link) return;
        const jobUrl = link.startsWith('http') ? link : `${BASE_URL}${link}`;
        const slug = slugFromJobUrl(jobUrl);
        const { company, title } = splitTitleCompany(rawTitle);
        const location = item.find('region').first().text().trim() || null;
        const category = item.find('category').first().text().trim() || null;
        const postedAt = parseRssDate(item.find('pubDate').first().text() || null);
        const descriptionHtml = item.find('description').first().text() || null;
        const logo = item.find('media\\:content').first().attr('url')
            ?? item.find('content').first().attr('url')
            ?? null;

        jobs.push({
            jobId: slug,
            slug,
            title,
            company,
            location,
            category,
            jobType: null,
            tags: category ? [category] : [],
            jobUrl,
            companyUrl: company
                ? `${BASE_URL}/company/${company.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-')}`
                : null,
            companyLogo: logo,
            descriptionHtml,
            descriptionText: htmlToText(descriptionHtml ? decodeEntities(descriptionHtml) : null),
            postedAt,
            sourceCategory,
        });
    });
    return jobs;
}

export interface JobDetailEnrichment {
    descriptionHtml: string | null;
    descriptionText: string | null;
    applyUrl: string | null;
    companyUrl: string | null;
    companyLogo: string | null;
    location: string | null;
    jobType: string | null;
    tags: string[];
}

export class WwrClient {
    private readonly getProxyUrl?: () => Promise<string | undefined>;
    private readonly maxRetries: number;
    private readonly log?: (message: string) => void;
    private warmed = false;

    constructor(options: WwrClientOptions = {}) {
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

    private async getText(url: string, referer = `${BASE_URL}/`): Promise<{ statusCode: number; body: string }> {
        for (let attempt = 1; attempt <= this.maxRetries; attempt += 1) {
            const dispatcher = await this.dispatcher();
            try {
                const res = await request(url, {
                    method: 'GET',
                    dispatcher,
                    headers: {
                        accept: 'text/html,application/xhtml+xml,application/rss+xml,application/xml;q=0.9,*/*;q=0.8',
                        'accept-language': 'en-US,en;q=0.9',
                        'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
                        referer,
                    },
                    headersTimeout: 30_000,
                    bodyTimeout: 30_000,
                });
                const body = await res.body.text();
                const status = res.statusCode ?? 0;
                // Rate-limit / overloaded → back off and retry. Challenge
                // pages get one extra attempt (each attempt may rotate the
                // outbound address) and then fail fast to the next source.
                if (status === 429 || status === 503 || (status === 403 && attempt < 2)) {
                    this.log?.(LogMessages.requestRetry);
                    await sleep(500 * attempt + Math.floor(Math.random() * 250));
                    continue;
                }
                if (status >= 400) {
                    throw new WwrClientError('Temporary service issue', url, status, false);
                }
                return { statusCode: status, body };
            } catch (error) {
                if (error instanceof WwrClientError && !error.retryable) throw error;
                if (attempt >= this.maxRetries) {
                    throw new WwrClientError(safeLog(error instanceof Error ? error.message : String(error)), url);
                }
                this.log?.(LogMessages.requestRetry);
                await sleep(400 * attempt);
            } finally {
                await dispatcher?.close().catch(() => undefined);
            }
        }
        throw new WwrClientError('Connection unavailable — please try again', url);
    }

    async fetchCategoryRss(slug: string): Promise<WwrFeedJob[]> {
        const url = `${BASE_URL}/categories/${slug}.rss`;
        const { body } = await this.getText(url);
        return parseRss(body, slug);
    }

    async fetchCategoryHtml(slug: string): Promise<WwrFeedJob[]> {
        const url = `${BASE_URL}/categories/${slug}`;
        const { body } = await this.getText(url);
        const $ = cheerio.load(body);
        const jobs: WwrFeedJob[] = [];
        $('li.new-listing-container, li[class*="listing-container"]').each((_, li) => {
            const root = $(li);
            const anchor = root.find('a[href*="/remote-jobs/"]').first();
            const href = anchor.attr('href')?.split('?')[0]?.trim();
            if (!href || href.includes('find-your-plan')) return;
            const jobUrl = href.startsWith('http') ? href : `${BASE_URL}${href}`;
            const slugId = slugFromJobUrl(jobUrl);
            const title = root.find('.new-listing__header__title__text').first().text().trim()
                || anchor.attr('aria-label')?.trim()
                || null;
            const company = root.find('.new-listing__company-name').first().text().trim() || null;
            const tags = root.find('.new-listing__categories__category').map((_, e) => $(e).text().trim()).get().filter(Boolean);
            const jobType = tags.find((t) => /full-time|part-time|contract|freelance|internship/i.test(t)) ?? null;
            const logoStyle = root.find('[style*="background-image"]').first().attr('style') ?? '';
            const logoMatch = logoStyle.match(/url\(([^)]+)\)/);
            const logo = logoMatch?.[1]?.replace(/['"]/g, '').trim() ?? null;
            const companyHref = root.find('a[href*="/company/"]').first().attr('href');
            jobs.push({
                jobId: slugId,
                slug: slugId,
                title,
                company,
                location: null,
                category: null,
                jobType,
                tags,
                jobUrl,
                companyUrl: companyHref ? (companyHref.startsWith('http') ? companyHref : `${BASE_URL}${companyHref}`) : null,
                companyLogo: logo,
                descriptionHtml: null,
                descriptionText: null,
                postedAt: null,
                sourceCategory: slug,
            });
        });
        return jobs;
    }

    /** Full category feed: RSS first (full descriptions), HTML cards fill gaps. */
    async fetchCategoryJobs(slug: string): Promise<WwrFeedJob[]> {
        try {
            const rssJobs = await this.fetchCategoryRss(slug);
            if (rssJobs.length) return rssJobs;
        } catch {
            /* fall through to HTML */
        }
        return this.fetchCategoryHtml(slug);
    }

    async fetchJobDetail(jobUrl: string): Promise<JobDetailEnrichment | null> {
        const url = jobUrl.startsWith('http') ? jobUrl.split('?')[0] : `${BASE_URL}${jobUrl}`;
        let body: string;
        try {
            ({ body } = await this.getText(url));
        } catch {
            return null;
        }
        if (body.includes('Just a moment') || body.includes('_cf_chl_opt')) return null;
        const $ = cheerio.load(body);
        const content = $('.listing-container, .job-content, main').first();
        const descriptionHtml = (content.length ? content.find('.redactor-styles, .listing-container__description, .job-description').first().html() : null)
            ?? (content.length ? content.html() : null)
            ?? $.root().html() ?? null;
        const applyHref = $('a[href*="#apply"], a.apply-button, a[href*="apply"]').first().attr('href') ?? null;
        const companyHref = $('a[href*="/company/"]').first().attr('href') ?? null;
        const logo = $('img[src*="imgix"], img[src*="logo"]').first().attr('src') ?? null;
        const location = $('.listing-container__location, [class*="headquarters"]').first().text().trim() || null;
        const tags = $('.new-listing__categories__category, .listing-tag').map((_, e) => $(e).text().trim()).get().filter(Boolean);
        void extractCompanyUrlFromDescription;
        return {
            descriptionHtml,
            descriptionText: htmlToText(descriptionHtml),
            applyUrl: applyHref ? new URL(applyHref, url).toString() : `${url}#apply`,
            companyUrl: companyHref ? new URL(companyHref, url).toString() : null,
            companyLogo: logo,
            location,
            jobType: tags.find((t) => /full-time|part-time|contract|freelance|internship/i.test(t)) ?? null,
            tags,
        };
    }
}

export function getBaseUrl(): string {
    return BASE_URL;
}
