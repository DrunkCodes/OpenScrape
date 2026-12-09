/**
 * Pure parsing functions for Talent.com search and job pages.
 *
 * Search cards carry stable `JobCard_*` hooks; job pages carry a
 * structured JobPosting block. Both parsers are side-effect free so they
 * can be unit-checked against saved pages.
 */

import * as cheerio from 'cheerio';
import type { Element } from 'domhandler';
import type { FeatureType, JobRecord } from '../types.js';
import { emptyJobRecord } from '../types.js';
import {
    cleanNumber,
    cleanText,
    joinLocation,
    normalizeEmploymentType,
    normalizeSalaryPeriod,
    toIsoDate,
} from './mapping.js';

const SITE_BASE = 'https://www.talent.com';

function clean(text: string | undefined | null): string | null {
    return cleanText(text ?? null);
}

function firstText($: cheerio.CheerioAPI, root: cheerio.Cheerio<Element>, infix: string): string | null {
    const el = root.find(`[class*="${infix}"]`).first();
    if (!el.length) return null;
    return clean(el.text());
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

/**
 * Parse one search-results page into fast job cards.
 * Each card links to its job page through the wrapper's detail id.
 */
export function parseSearchPage(html: string, ctx: CardContext): JobRecord[] {
    const $ = cheerio.load(html);
    const scrapedAt = new Date().toISOString();
    const jobs: JobRecord[] = [];

    $('[data-testid^="jobcard-container-"]').each((_, wrapper) => {
        const $wrap = $(wrapper);
        const jobId = $wrap.attr('data-new-id')?.trim() || null;
        const rankRaw = $wrap.attr('data-rank')?.trim();
        const position = rankRaw && /^\d+$/.test(rankRaw) ? Number.parseInt(rankRaw, 10) : null;
        const $card = $wrap.find('[data-testid="job-card-unified"]').first();
        const scope = $card.length ? $card : $wrap;

        const title = firstText($, scope, 'JobCard_title');
        const company = firstText($, scope, 'JobCard_company');
        const location = firstText($, scope, 'JobCard_location');
        const snippet = firstText($, scope, 'JobCard_snippet');
        const postedRaw = firstText($, scope, 'JobCard_timeText');
        const postedText = postedRaw ? postedRaw.replace(/^Last updated:\s*/i, '').trim() || null : null;
        const logo = scope.find('img[class*="JobCard_logoImage"]').first().attr('src')?.trim() || null;

        // Salary + employment-type chips shown beside the snippet.
        let salary: string | null = null;
        let employmentType: string | null = null;
        scope.find('[class*="tagsJob"] span, [class*="tagsJob"] title').each((_, el) => {
            const t = clean($(el).text());
            if (!t || t.length > 80) return;
            if (!salary && /\$[\d,]/.test(t)) salary = t;
            else if (!employmentType && /full-time|part-time|contract|temporary|internship|casual|remote/i.test(t)) {
                employmentType = t;
            }
        });

        if (!jobId && !title) return;

        const job = emptyJobRecord();
        job.featureType = ctx.featureType;
        job.jobId = jobId;
        job.title = title;
        job.company = company;
        job.companyLogo = logo || null;
        job.location = location;
        job.salary = salary;
        job.snippet = snippet;
        job.postedText = postedText;
        job.employmentType = employmentType;
        job.jobUrl = jobId ? `${SITE_BASE}/view?id=${jobId}` : '';
        job.searchQuery = ctx.searchQuery;
        job.searchLocation = ctx.searchLocation;
        job.position = position;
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

/** Find the structured JobPosting block on a job page. */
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

function employmentTypeOf(value: JobPostingJsonLd['employmentType']): string | null {
    return normalizeEmploymentType(value ?? null);
}

/**
 * Enrich a job row in place with its full job-page record.
 * Fields that cannot be found stay null — the row is always returned.
 */
export function enrichFromJobPage(job: JobRecord, html: string): JobRecord {
    const posting = extractJobPosting(html);
    if (!posting) return job;

    job.detailsFetched = true;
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
    if (!job.employmentType) job.employmentType = employmentTypeOf(posting.employmentType);
    const postedAt = toIsoDate(posting.datePosted);
    if (postedAt) job.postedAt = postedAt;
    const salary = posting.baseSalary;
    if (salary?.value) {
        const min = cleanNumber(salary.value.minValue);
        const max = cleanNumber(salary.value.maxValue);
        if (min != null) job.salaryMin = min;
        if (max != null) job.salaryMax = max;
        if (salary.currency) job.salaryCurrency = salary.currency;
        const period = normalizeSalaryPeriod(salary.value.unitText);
        if (period) job.salaryPeriod = period;
        if (!job.salary && (job.salaryMin != null || job.salaryMax != null)) {
            const range =
                job.salaryMin != null && job.salaryMax != null
                    ? `${job.salaryMin}–${job.salaryMax}`
                    : String(job.salaryMin ?? job.salaryMax);
            job.salary = `${job.salaryCurrency ?? ''} ${range} ${job.salaryPeriod ?? ''}`.trim() || null;
        }
    }
    return job;
}

/**
 * Build a full job row from a job page alone (Scrape-by-URL path).
 * Falls back to page metadata when the structured block is thin.
 */
export function parseJobPage(html: string, jobUrl: string, jobId: string | null): JobRecord {
    const job = emptyJobRecord();
    job.featureType = 'scrape_by_url';
    job.jobId = jobId;
    job.jobUrl = jobUrl;
    job.source = 'talent_job_page';

    const $ = cheerio.load(html);
    const titleTag = clean($('meta[property="og:title"]').attr('content') || $('title').first().text());
    if (titleTag) job.title = titleTag.split(' | ')[0].split(' – ')[0].split(' - ')[0].trim() || null;

    return enrichFromJobPage(job, html);
}
