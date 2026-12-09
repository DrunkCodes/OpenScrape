/**
 * Pure parsing functions for Guardian Jobs search and job pages.
 *
 * Search cards carry stable `lister__item` hooks; job pages carry a
 * definition list plus tabbed description blocks. Both parsers are
 * side-effect free so they can be unit-checked against saved pages.
 */

import * as cheerio from 'cheerio';
import type { FeatureType, JobRecord } from '../types.js';
import { emptyJobRecord } from '../types.js';
import {
    cleanNumber,
    cleanText,
    normalizeEmploymentType,
    normalizeSalaryPeriod,
} from './mapping.js';

const SITE_BASE = 'https://jobs.theguardian.com';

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

function absolutize(src: string | null | undefined): string | null {
    if (!src) return null;
    const t = src.trim();
    if (!t) return null;
    if (/^https?:\/\//i.test(t)) return t;
    if (t.startsWith('//')) return `https:${t}`;
    if (t.startsWith('/')) return `${SITE_BASE}${t}`;
    return t;
}

export interface CardContext {
    searchQuery: string | null;
    searchLocation: string | null;
    featureType: FeatureType;
    source: string;
}

function metaText($item: cheerio.Cheerio<any>, suffix: string): string | null {
    const el = $item.find(`.lister__meta-item--${suffix}`).first();
    if (!el.length) return null;
    return clean(el.text());
}

/**
 * Parse one search-results page into fast job cards.
 * Each card links to its job page through the lister item id + header link.
 */
export function parseSearchPage(html: string, ctx: CardContext): JobRecord[] {
    const $ = cheerio.load(html);
    const scrapedAt = new Date().toISOString();
    const jobs: JobRecord[] = [];
    let position = 0;

    $('#listing .lister__item, li.lister__item').each((_, li) => {
        const $item = $(li);
        position += 1;

        const idAttr = ($item.attr('id') || '').trim();
        const idMatch = idAttr.match(/item-(\d{4,})/);
        const headerLink = $item.find('.lister__header a').first();
        const href = (headerLink.attr('href') || '').trim();
        const hrefId = href.match(/\/job\/(\d{4,})\/?/i);
        const jobId = idMatch?.[1] ?? hrefId?.[1] ?? null;

        const title = clean(headerLink.find('span').first().text() || headerLink.text());
        const location = metaText($item, 'location');
        const salary = metaText($item, 'salary');
        const company = metaText($item, 'recruiter');
        const snippet = clean($item.find('.lister__description').first().text());
        const postedText = clean($item.find('.job-actions .text-error').first().text());

        const img = $item.find('img.lister__logo').first();
        const logo = absolutize(img.attr('data-src') || img.attr('src'));

        if (!jobId && !title) return;

        const job = emptyJobRecord();
        job.featureType = ctx.featureType;
        job.jobId = jobId;
        job.title = title;
        job.company = company;
        job.companyLogo = logo;
        job.location = location;
        job.salary = salary;
        job.snippet = snippet;
        job.postedText = postedText;
        job.jobUrl = jobId
            ? href && href.startsWith('/job/')
                ? `${SITE_BASE}${href.split('?')[0].split('#')[0]}`
                : `${SITE_BASE}/job/${jobId}/`
            : href && href.startsWith('/job/')
              ? `${SITE_BASE}${href.split('?')[0].split('#')[0]}`
              : '';
        job.searchQuery = ctx.searchQuery;
        job.searchLocation = ctx.searchLocation;
        job.position = position;
        job.source = ctx.source;
        job.scrapedAt = scrapedAt;
        parseSalaryBits(job);
        jobs.push(job);
    });

    return jobs;
}

/** True when the search page exposes a next-page link. */
export function hasNextPage(html: string, page: number): boolean {
    const $ = cheerio.load(html);
    const paginator = $('.paginator');
    if (paginator.length) {
        const text = paginator.text();
        if (/next/i.test(text)) return true;
        const links = paginator.find('a[href]');
        for (const el of links.toArray()) {
            const href = ($(el).attr('href') || '').toLowerCase();
            const label = ($(el).text() || '').toLowerCase();
            if (label.includes('next') || href.includes(`page=${page + 1}`)) return true;
        }
        // Paginator exists but no next link → last page.
        return false;
    }
    // No paginator markup: keep going while cards fill a page.
    return true;
}

function definitionValue($: cheerio.CheerioAPI, label: string): string | null {
    let found: string | null = null;
    $('dl dt').each((_, dt) => {
        if (found) return;
        if (clean($(dt).text())?.toLowerCase() === label.toLowerCase()) {
            found = clean($(dt).next('dd').text());
        }
    });
    return found;
}

function definitionLink($: cheerio.CheerioAPI, label: string): string | null {
    let found: string | null = null;
    $('dl dt').each((_, dt) => {
        if (found) return;
        if (clean($(dt).text())?.toLowerCase() === label.toLowerCase()) {
            const dd = $(dt).next('dd');
            found = clean(dd.find('a').first().text()) || clean(dd.text());
        }
    });
    return found;
}

/** Split a salary string into min/max/currency/period bits. */
export function parseSalaryBits(job: JobRecord): JobRecord {
    if (!job.salary) return job;
    const raw = job.salary;
    const nums = [...raw.matchAll(/£\s?([\d,]+(?:\.\d+)?)/g)].map((m) =>
        cleanNumber(m[1].replace(/,/g, '')),
    );
    if (nums.length >= 2 && nums[0] != null && nums[1] != null) {
        job.salaryMin = Math.min(nums[0], nums[1]);
        job.salaryMax = Math.max(nums[0], nums[1]);
    } else if (nums.length === 1 && nums[0] != null) {
        if (/[-–—]|to/i.test(raw)) {
            job.salaryMin = nums[0];
        } else {
            job.salaryMin = nums[0];
            job.salaryMax = nums[0];
        }
    }
    if (/£/.test(raw)) job.salaryCurrency = 'GBP';
    const period = normalizeSalaryPeriod(raw);
    if (period) job.salaryPeriod = period;
    return job;
}

/**
 * Enrich a job row in place with its full job-page record.
 * Fields that cannot be found stay null — the row is always returned.
 */
export function enrichFromJobPage(job: JobRecord, html: string): JobRecord {
    const $ = cheerio.load(html);

    job.detailsFetched = true;

    const h1 = clean($('h1').first().text());
    if (!job.title && h1) job.title = h1;

    const employer = definitionLink($, 'Employer');
    if (!job.company && employer) job.company = employer;
    const location = definitionValue($, 'Location');
    if (!job.location && location) job.location = location;
    const salary = definitionValue($, 'Salary');
    if (!job.salary && salary) {
        job.salary = salary;
        parseSalaryBits(job);
    }
    const closing = definitionValue($, 'Closing date');
    if (closing) {
        if (!job.postedText) job.postedText = `Closing date: ${closing}`;
    }
    const contract = definitionValue($, 'Contract') || definitionLink($, 'Contract');
    const hours = definitionValue($, 'Hours') || definitionLink($, 'Hours');
    const jobType = definitionValue($, 'Job type') || definitionLink($, 'Job type');
    const typeBits = [contract, hours, jobType].filter(Boolean).join(', ');
    if (!job.employmentType && typeBits) {
        job.employmentType = normalizeEmploymentType(typeBits) ?? typeBits;
    }

    const descHtml =
        $('#job-description .mds-prose').first().html() ||
        $('#job-description').first().html();
    const descText = htmlToText(descHtml);
    if (descText) job.descriptionText = descText;

    if (!job.jobId) {
        const m = html.match(/"jobId"\s*:\s*"(\d{4,})"/) || html.match(/JobId[^0-9]{0,10}(\d{4,})/i);
        if (m) job.jobId = m[1];
    }

    return job;
}

/**
 * Build a full job row from a job page alone (Scrape-by-URL path).
 * Falls back to page metadata when the definition list is thin.
 */
export function parseJobPage(html: string, jobUrl: string, jobId: string | null): JobRecord {
    const job = emptyJobRecord();
    job.featureType = 'scrape_by_url';
    job.jobId = jobId;
    job.jobUrl = jobUrl;
    job.source = 'guardian_job_page';

    const $ = cheerio.load(html);
    const titleTag = clean($('meta[property="og:title"]').attr('content') || $('title').first().text());
    if (titleTag) {
        job.title =
            titleTag
                .split('|')[0]
                .split('–')[0]
                .split(' - ')[0]
                .trim() || null;
    }

    return enrichFromJobPage(job, html);
}
