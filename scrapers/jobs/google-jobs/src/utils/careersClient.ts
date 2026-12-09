import type { Browser, BrowserContext, Page } from 'playwright';
import { parseCareersSearchHtml } from '../parsers/careers.js';
import type { JobRecord } from '../types.js';
import { getBrowserRef } from './sessionBootstrap.js';
import { closeSharedBrowser } from './playwrightLaunch.js';

export { closeSharedBrowser };

const CAREERS_BASE = 'https://www.google.com/about/careers/applications/jobs/results';
const CHROME_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function ensureBrowser(headless: boolean): Promise<Browser> {
    return getBrowserRef(headless);
}

export interface CareersClientOptions {
    /** @deprecated Always uses direct connection */
    getProxyUrl?: () => Promise<string | undefined>;
    /** @deprecated Always uses direct connection */
    useProxy?: boolean;
    headless?: boolean;
    log?: (message: string) => void;
}

export interface CareersSearchOptions {
    query: string;
    location?: string;
    page?: number;
    pageToken?: string | null;
    searchQuery: string | null;
    searchLocation: string | null;
    searchTaskIndex: number | null;
    searchTaskLabel: string | null;
    includeRaw?: boolean;
}

export function buildCareersSearchUrl(query: string, location?: string, page = 0): string {
    const params = new URLSearchParams();
    params.set('q', query.trim());
    if (location?.trim()) params.set('location', location.trim());
    if (page > 0) params.set('page', String(page + 1));
    return `${CAREERS_BASE}?${params.toString()}`;
}

async function loadCareersPage(
    page: Page,
    url: string,
    pageIndex: number,
    log?: (message: string) => void,
): Promise<void> {
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 120000 });
    await page.waitForTimeout(4000);
    try {
        await page.waitForSelector('a[jsname="hSRGPd"], a[href*="jobs/results/"]', { timeout: 25000 });
    } catch {
        log?.('Preparing Google Careers results…');
    }

    if (pageIndex > 0) {
        for (let i = 0; i < pageIndex; i += 1) {
            const more = page.locator('button:has-text("Load more"), span:has-text("Load more")').first();
            if (await more.count()) {
                await more.click({ timeout: 5000 }).catch(() => undefined);
                await page.waitForTimeout(2500);
            }
        }
    }
}

export class CareersClient {
    private readonly headless: boolean;
    private readonly log?: (message: string) => void;

    constructor(options: CareersClientOptions) {
        this.headless = options.headless !== false;
        this.log = options.log;
    }

    private async openContext(): Promise<BrowserContext> {
        const browser = await ensureBrowser(this.headless);
        return browser.newContext({
            locale: 'en-US',
            userAgent: CHROME_UA,
            viewport: { width: 1366, height: 900 },
        });
    }

    private async loadOnce(
        url: string,
        pageIndex: number,
        options: CareersSearchOptions,
    ): Promise<{ jobs: JobRecord[]; nextPageToken: string | null }> {
        const context = await this.openContext();
        const page = await context.newPage();

        try {
            this.log?.(`Loading Google Careers page ${pageIndex + 1}…`);
            await loadCareersPage(page, url, pageIndex, this.log);

            const html = await page.content();
            const jobs = parseCareersSearchHtml(html, {
                searchQuery: options.searchQuery,
                searchLocation: options.searchLocation,
                searchTaskIndex: options.searchTaskIndex,
                searchTaskLabel: options.searchTaskLabel,
                page: pageIndex + 1,
                includeRaw: options.includeRaw,
            });

            const hasNext = await page.locator('button:has-text("Load more"), span:has-text("Load more")').count() > 0;
            const nextPageToken = hasNext && jobs.length ? String(pageIndex + 1) : null;

            this.log?.(`Found ${jobs.length} job(s) on Google Careers page ${pageIndex + 1}`);
            return { jobs, nextPageToken };
        } finally {
            await page.close();
            await context.close();
        }
    }

    async fetchSearchPage(options: CareersSearchOptions): Promise<{ jobs: JobRecord[]; nextPageToken: string | null }> {
        const pageIndex = options.page ?? 0;
        const url = buildCareersSearchUrl(options.query, options.location, pageIndex);

        let lastError: Error | null = null;

        for (let attempt = 1; attempt <= 2; attempt += 1) {
            try {
                if (attempt > 1) {
                    this.log?.(`Retrying Google Careers page ${pageIndex + 1}…`);
                }
                return await this.loadOnce(url, pageIndex, options);
            } catch (error) {
                lastError = error as Error;
            }
        }

        throw lastError ?? new Error('Careers page load failed');
    }
}