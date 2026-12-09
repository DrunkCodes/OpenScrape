import type { Browser } from 'playwright';
import { CookieJar } from 'tough-cookie';
import type { ParseSearchOptions } from '../parsers/search.js';
import { parseSearchPage } from '../parsers/search.js';
import type { JobRecord } from '../types.js';
import type { JobLinkEnrichment } from './applyLinkExtract.js';
import { enrichJobLinksOnPage, mergeLinkEnrichment } from './applyLinkExtract.js';
import { exportPlaywrightCookies, importCookiesToJar } from './cookieJar.js';
import { closeSharedBrowser, launchSharedBrowser } from './playwrightLaunch.js';
import { parseProxyUrlForPlaywright } from './playwrightProxy.js';
import type { JobDatePosted, JobRemote, JobType } from '../types.js';
import { buildSearchUrl } from './url.js';

export { closeSharedBrowser };

const CHROME_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export interface BootstrapResult {
    jar: CookieJar;
    html: string;
    hasJobs: boolean;
    blocked: boolean;
    linkEnrichments?: Record<string, JobLinkEnrichment>;
    nextPageToken?: string | null;
}

export interface SessionBootstrapOptions {
    /** @deprecated Always direct */
    proxyUrl?: string;
    /** @deprecated Always direct */
    useProxy?: boolean;
    query: string;
    location?: string;
    language?: string;
    country?: string;
    domain?: string;
    headless?: boolean;
    nextPageToken?: string | null;
    radiusKm?: number | null;
    datePosted?: JobDatePosted;
    jobTypes?: JobType[];
    jobRemote?: JobRemote[];
    uule?: string;
    uds?: string;
    chips?: string;
    maxJobs?: number;
    parseContext?: ParseSearchOptions;
    onJobEnriched?: (job: JobRecord) => Promise<void>;
    shouldContinue?: () => boolean | Promise<boolean>;
    log?: (message: string) => void;
}

export async function getBrowserRef(headless: boolean): Promise<Browser> {
    return launchSharedBrowser(headless);
}

function pageMarkers(html: string) {
    return {
        SG_REL: (html.match(/SG_REL/g) || []).length,
        EimVGf: (html.match(/EimVGf/g) || []).length,
        BjJfJf: (html.match(/BjJfJf/g) || []).length,
        AF: (html.match(/AF_initDataCallback/g) || []).length,
        captcha: /recaptcha|unusual traffic|sorry/i.test(html),
    };
}

async function acceptConsent(page: import('playwright').Page): Promise<void> {
    const consentBtn = page.locator(
        'button:has-text("Accept all"), button:has-text("Reject all"), button:has-text("I agree")',
    ).first();
    if (await consentBtn.count()) {
        await consentBtn.click({ timeout: 5000 }).catch(() => undefined);
        await page.waitForTimeout(1500);
    }
}

async function loadGoogleJobsPage(
    options: SessionBootstrapOptions,
    proxyUrl: string | undefined,
    _routeLabel: string,
    attempt: number,
): Promise<BootstrapResult> {
    const domain = options.domain ?? 'google.com';
    const searchUrl = buildSearchUrl({
        query: options.query,
        location: options.location,
        language: options.language ?? 'en',
        country: options.country ?? 'us',
        domain,
        nextPageToken: options.nextPageToken,
        radiusKm: options.radiusKm,
        datePosted: options.datePosted,
        jobTypes: options.jobTypes,
        jobRemote: options.jobRemote,
        uule: options.uule,
        uds: options.uds,
        chips: options.chips,
    });

    const proxy = parseProxyUrlForPlaywright(proxyUrl);
    const browser = await getBrowserRef(options.headless !== false);
    const context = await browser.newContext({
        locale: 'en-US',
        userAgent: CHROME_UA,
        viewport: { width: 1366, height: 900 },
        proxy,
    });

    const jar = new CookieJar();
    const page = await context.newPage();

    try {
        await page.goto(searchUrl, { waitUntil: 'domcontentloaded', timeout: 120000 });
        await acceptConsent(page);
        await page.waitForTimeout(4000 + attempt * 2000);

        try {
            await page.waitForSelector('.EimVGf, .BjJfJf, .nJXhWc, [data-share-url]', { timeout: 20000 });
        } catch {
            // Results may still be present in page content
        }

        let html = await page.content();
        let markers = pageMarkers(html);

        if (!markers.EimVGf && !markers.BjJfJf && !markers.AF && (markers.captcha || html.length < 20000)) {
            await page.waitForTimeout(8000);
            html = await page.content();
            markers = pageMarkers(html);
        }

        const cookies = exportPlaywrightCookies(await context.cookies());
        await importCookiesToJar(cookies, jar, `https://www.${domain}`);

        const hasJobs = markers.EimVGf > 0 || markers.BjJfJf > 0 || markers.AF > 0;
        const blocked = !hasJobs && (markers.SG_REL > 0 || markers.captcha || html.length < 20000);

        let linkEnrichments: Record<string, JobLinkEnrichment> | undefined;
        let nextPageToken: string | null | undefined;
        const parsed = options.parseContext && hasJobs ? parseSearchPage(html, options.parseContext) : null;
        nextPageToken = parsed?.nextPageToken ?? null;
        const jobsById = new Map<string, JobRecord>();
        if (parsed) {
            for (const job of parsed.jobs) {
                const key = job.htidocid ?? job.jobId;
                if (key) jobsById.set(key, job);
            }
        }

        if (hasJobs && options.maxJobs && options.maxJobs > 0) {
            options.log?.('Collecting employer apply links…');
            const enrichedIds = new Set<string>();
            linkEnrichments = await enrichJobLinksOnPage(
                page,
                options.maxJobs,
                options.onJobEnriched && parsed
                    ? async (htidocid, enrichment) => {
                        const base = jobsById.get(htidocid);
                        if (!base) return;
                        enrichedIds.add(htidocid);
                        await options.onJobEnriched!(mergeLinkEnrichment(base, { [htidocid]: enrichment }));
                    }
                    : undefined,
                options.shouldContinue,
            );

            if (options.onJobEnriched && parsed) {
                for (const job of parsed.jobs.slice(0, options.maxJobs)) {
                    const key = job.htidocid ?? job.jobId;
                    if (!key || enrichedIds.has(key)) continue;
                    await options.onJobEnriched(job);
                }
            }
        }

        return { jar, html, hasJobs, blocked, linkEnrichments, nextPageToken };
    } finally {
        await page.close().catch(() => undefined);
        await context.close().catch(() => undefined);
    }
}

export async function fetchGoogleJobsViaPlaywright(options: SessionBootstrapOptions): Promise<BootstrapResult> {
    let last: BootstrapResult | null = null;
    let lastError: Error | null = null;

    for (let attempt = 1; attempt <= 2; attempt += 1) {
        try {
            const result = await loadGoogleJobsPage(options, undefined, 'direct — no proxy', attempt);
            if (result.hasJobs) return result;
            last = result;
        } catch (error) {
            lastError = error as Error;
        }
    }

    if (last) return last;
    throw lastError ?? new Error('Playwright search failed');
}

/** @deprecated Use fetchGoogleJobsViaPlaywright */
export async function bootstrapGoogleJobsSession(options: SessionBootstrapOptions): Promise<BootstrapResult> {
    return fetchGoogleJobsViaPlaywright(options);
}