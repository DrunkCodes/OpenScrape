/**
 * Pure parsing functions for CWJobs search and job pages.
 *
 * Search cards carry stable `job-item` hooks; job pages carry a structured
 * JobPosting block when reachable. Both parsers are side-effect free so
 * they can be unit-checked against saved pages.
 */

import * as cheerio from 'cheerio';
import type { Element } from 'domhandler';
import type { FeatureType, JobRecord } from '../types.js';
import { emptyJobRecord } from '../types.js';
import { extractJobId } from './cwjobsClient.js';
import {
    cleanNumber,
    cleanText,
    joinLocation,
    normalizeEmploymentType,
    normalizeSalaryPeriod,
} from './mapping.js';

function clean(text: string | undefined | null): string | null {
    return cleanText(text ?? null);
}

/** Strip markup to plain text. */
export function htmlToText(html: string | null | undefined): string | null {
    if (!html) return null;
    const $ = cheerio.load(html);
    $('script, style').remove();
    return clean($.root().text());
}

export interface CardContext {
    searchQuery: string | null;
    searchLocation: string | null;
    featureType: FeatureType;
    source: string;
}

function cardText($: cheerio.CheerioAPI, root: cheerio.Cheerio<Element>, selector: string): string | null {
    const el = root.find(selector).first();
    if (!el.length) return null;
    return clean(el.text());
}

function cardLogo($: cheerio.CheerioAPI, root: cheerio.Cheerio<Element>): string | null {
    // The scripted img starts as a placeholder — the noscript copy is real.
    // (Parsed separately: noscript children load as text, not elements.)
    const noscriptHtml = root.find('noscript').first().html();
    if (noscriptHtml) {
        const $$ = cheerio.load(noscriptHtml);
        const src = $$('img').first().attr('src')?.trim();
        if (src && /^https?:\/\//i.test(src)) return src;
    }
    let found: string | null = null;
    root.find('img').each((_, el) => {
        if (found) return;
        const s = $(el).attr('src')?.trim() ?? '';
        const alt = $(el).attr('alt')?.trim() ?? '';
        if (/^https?:\/\//i.test(s) && !/gif;base64|placeholder|blank|spacer/i.test(s) && alt) found = s;
    });
    return found;
}

/** Parse a £ salary line into min/max + currency + period. */
export function parseSalaryText(raw: string | null): {
    salaryMin: number | null;
    salaryMax: number | null;
    salaryCurrency: string | null;
    salaryPeriod: string | null;
} {
    const out = { salaryMin: null as number | null, salaryMax: null as number | null, salaryCurrency: null as string | null, salaryPeriod: null as string | null };
    if (!raw) return out;
    const amounts = [...raw.matchAll(/£\s?([\d,]+(?:\.\d+)?)/g)]
        .map((m) => cleanNumber(m[1]))
        .filter((n): n is number => n != null);
    if (!amounts.length) return out;
    out.salaryMin = Math.min(...amounts);
    out.salaryMax = Math.max(...amounts);
    out.salaryCurrency = 'GBP';
    const low = raw.toLowerCase();
    if (/per annum|p\.?\s?a\.?|a year|\/yr|yearly|annual/.test(low)) out.salaryPeriod = 'YEAR';
    else if (/per month|\/mo|monthly/.test(low)) out.salaryPeriod = 'MONTH';
    else if (/per week|\/wk|weekly/.test(low)) out.salaryPeriod = 'WEEK';
    else if (/per day|\/day|daily/.test(low)) out.salaryPeriod = 'DAY';
    else if (/per hour|\/hr|hourly/.test(low)) out.salaryPeriod = 'HOUR';
    else out.salaryPeriod = null;
    return out;
}

/** Turn “3 days ago” style labels into ISO dates. */
export function parsePostedText(raw: string | null): string | null {
    if (!raw) return null;
    const low = raw.toLowerCase().trim();
    if (/^(just now|today|new)$/.test(low)) return new Date().toISOString();
    if (/^yesterday$/.test(low)) return new Date(Date.now() - 86_400_000).toISOString();
    const m = low.match(/(\d+)\s*(minute|hour|day|week|month|year)s?\s*ago/);
    if (!m) return null;
    const n = Number.parseInt(m[1], 10);
    const unit = m[2];
    const ms =
        unit === 'minute' ? n * 60_000
        : unit === 'hour' ? n * 3_600_000
        : unit === 'day' ? n * 86_400_000
        : unit === 'week' ? n * 7 * 86_400_000
        : unit === 'month' ? n * 30 * 86_400_000
        : n * 365 * 86_400_000;
    return new Date(Date.now() - ms).toISOString();
}

function detectEmploymentType(cardPlainText: string | null): string | null {
    if (!cardPlainText) return null;
    const found: string[] = [];
    const low = ` ${cardPlainText.toLowerCase()} `;
    if (low.includes('full-time') || low.includes('full time')) found.push('Full-time');
    if (low.includes('part-time') || low.includes('part time')) found.push('Part-time');
    if (low.includes('contract')) found.push('Contract');
    if (low.includes('temporary') || low.includes(' temp ')) found.push('Temporary');
    if (low.includes('permanent')) found.push('Permanent');
    return found.length ? normalizeEmploymentType(found) : null;
}

/**
 * Parse one search-results page into fast job cards.
 * Each card links to its job view through the title anchor.
 */
export function parseSearchPage(html: string, ctx: CardContext): JobRecord[] {
    const $ = cheerio.load(html);
    const scrapedAt = new Date().toISOString();
    const jobs: JobRecord[] = [];

    $('[data-testid="job-item"]').each((index, card) => {
        const root = $(card);
        const idAttr = root.attr('id')?.trim() ?? '';
        const idFromAttr = /^job-item-(\d{5,})$/.exec(idAttr)?.[1] ?? null;

        // Logo first (reads the noscript copy), then drop embedded style/script
        // blocks so field text never includes stylesheet content.
        const logo = cardLogo($, root);
        root.find('script, style').remove();

        const titleEl = root.find('[data-testid="job-item-title"]').first();
        const title = titleEl.length ? clean(titleEl.text()) : null;
        const href = titleEl.length ? titleEl.attr('href')?.trim() || null : null;
        const jobId = (href ? extractJobId(href) : null) ?? idFromAttr;

        if (!jobId && !title) return;

        const company = cardText($, root, '[data-at="job-item-company-name"]');
        const location = cardText($, root, '[data-at="job-item-location"]');
        const salary = cardText($, root, '[data-at="job-item-salary-info"]');
        const snippetRaw = cardText($, root, '[data-at="jobcard-content"]');
        // The snippet repeats itself for the expander — keep the first half.
        const snippet = snippetRaw && snippetRaw.length > 400
            ? snippetRaw.slice(0, Math.ceil(snippetRaw.length / 2)).trim() || snippetRaw
            : snippetRaw;
        const postedRaw = cardText($, root, '[data-at="job-item-timeago"]');
        const postedText = postedRaw
            ?.replace(/^posted\s*/i, '')
            .trim() || null;

        const plain = clean(root.text());
        const employmentType = detectEmploymentType(plain);
        const pay = parseSalaryText(salary);

        const job = emptyJobRecord();
        job.featureType = ctx.featureType;
        job.jobId = jobId;
        job.title = title;
        job.company = company;
        job.companyLogo = logo;
        job.location = location;
        job.salary = salary;
        job.salaryMin = pay.salaryMin;
        job.salaryMax = pay.salaryMax;
        job.salaryCurrency = pay.salaryCurrency;
        job.salaryPeriod = pay.salaryPeriod;
        job.snippet = snippet;
        job.postedText = postedText;
        job.postedAt = parsePostedText(postedText);
        job.employmentType = employmentType;
        job.jobUrl = href ?? '';
        job.searchQuery = ctx.searchQuery;
        job.searchLocation = ctx.searchLocation;
        job.position = index + 1;
        job.source = ctx.source;
        job.scrapedAt = scrapedAt;
        jobs.push(job);
    });

    return jobs;
}

interface JobPostingJsonLd {
    title?: string;
    description?: string;
    datePosted?: string;
    employmentType?: string | string[];
    hiringOrganization?: { name?: string; logo?: string };
    jobLocation?: { address?: { addressLocality?: string; addressRegion?: string; addressCountry?: string; streetAddress?: string } };
    baseSalary?: {
        currency?: string;
        value?: { minValue?: number; maxValue?: number; unitText?: string };
    };
    identifier?: { name?: string; value?: string };
}

/** Find the structured JobPosting block on a job view. */
export function extractJobPosting(html: string): JobPostingJsonLd | null {
    const $ = cheerio.load(html);
    const blocks: string[] = [];
    $('script[type="application/ld+json"]').each((_, el) => {
        const text = $(el).contents().text();
        if (text) blocks.push(text);
    });

    for (const block of blocks) {
        let parsed: unknown;
        try {
            parsed = JSON.parse(block);
        } catch {
            continue;
        }
        const candidates: unknown[] = Array.isArray(parsed) ? parsed : [parsed];
        const queue: unknown[] = [...candidates];
        while (queue.length) {
            const node = queue.shift() as Record<string, unknown> | null;
            if (!node || typeof node !== 'object') continue;
            if (node['@type'] === 'JobPosting') return node as unknown as JobPostingJsonLd;
            const graph = node['@graph'];
            if (Array.isArray(graph)) queue.push(...graph);
        }
    }
    return null;
}

function composeLocation(posting: JobPostingJsonLd): string | null {
    const a = posting.jobLocation?.address;
    if (!a) return null;
    return joinLocation([a.addressLocality, a.addressRegion, a.addressCountry]);
}

/**
 * Enrich a job row in place with its full job-view record.
 * Fields that cannot be found stay null — the row is always returned.
 */
export function enrichFromJobPage(job: JobRecord, html: string): JobRecord {
    const posting = extractJobPosting(html);
    const $ = cheerio.load(html);
    job.detailsFetched = true;

    if (posting) {
        if (!job.title) job.title = clean(posting.title);
        if (posting.description) {
            const text = htmlToText(posting.description);
            if (text) job.descriptionText = text;
        }
        const org = posting.hiringOrganization;
        if (!job.company && org?.name) job.company = clean(org.name);
        if (!job.companyLogo && org?.logo) job.companyLogo = org.logo.trim() || null;
        const loc = composeLocation(posting);
        if (!job.location && loc) job.location = loc;
        if (!job.employmentType) job.employmentType = normalizeEmploymentType(posting.employmentType ?? null);
        if (!job.postedAt && posting.datePosted) {
            const d = new Date(posting.datePosted);
            if (!Number.isNaN(d.getTime())) job.postedAt = d.toISOString();
        }
        const salary = posting.baseSalary;
        if (salary?.value) {
            const min = cleanNumber(salary.value.minValue);
            const max = cleanNumber(salary.value.maxValue);
            if (min != null) job.salaryMin = min;
            if (max != null) job.salaryMax = max;
            if (salary.currency) job.salaryCurrency = salary.currency;
            const period = normalizeSalaryPeriod(salary.value.unitText);
            if (period) job.salaryPeriod = period;
        }
    }

    // Metadata fallbacks when the structured block is thin.
    if (!job.title) {
        const titleTag = clean($('meta[property="og:title"]').attr('content') || $('title').first().text());
        if (titleTag) job.title = titleTag.split('|')[0].split('–')[0].split('-')[0].trim() || null;
    }
    if (!job.descriptionText) {
        const desc = clean($('meta[name="description"]').attr('content') || $('meta[property="og:description"]').attr('content'));
        if (desc) job.descriptionText = desc;
    }
    return job;
}

/**
 * Build a job row from a job view alone (Scrape-by-URL path).
 * Falls back to page metadata when the structured block is thin.
 */
export function parseJobPage(html: string, jobUrl: string, jobId: string | null): JobRecord {
    const job = emptyJobRecord();
    job.featureType = 'scrape_by_url';
    job.jobId = jobId;
    job.jobUrl = jobUrl;
    job.source = 'cwjobs_job_page';
    return enrichFromJobPage(job, html);
}
