/**
 * Pure parsing functions for Job Bank Canada search and posting pages.
 *
 * Search cards carry stable `resultJobItem` hooks with date / business /
 * location / salary / job-number list items; posting pages carry a
 * schema.org JobPosting block plus NOC and vacancy details. Both parsers
 * are side-effect free so they can be unit-checked against saved pages.
 */

import * as cheerio from 'cheerio';
import type { FeatureType, JobRecord } from '../types.js';
import { emptyJobRecord } from '../types.js';
import {
    cleanNumber,
    cleanText,
    normalizeEmploymentType,
    toIsoDate,
} from './mapping.js';

const SITE_BASE = 'https://www.jobbank.gc.ca';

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

function liText($item: cheerio.Cheerio<any>, selector: string): string | null {
    const el = $item.find(selector).first();
    if (!el.length) return null;
    el.find('.wb-inv').remove();
    return clean(el.text());
}

/**
 * Parse one search-results page into fast job cards.
 * Each card links to its posting page through the article id + item link.
 */
export function parseSearchPage(html: string, ctx: CardContext): JobRecord[] {
    const $ = cheerio.load(html);
    const scrapedAt = new Date().toISOString();
    const jobs: JobRecord[] = [];
    let position = 0;

    $('a.resultJobItem').each((_, anchor) => {
        const $anchor = $(anchor);
        position += 1;

        const href = ($anchor.attr('href') || '').trim();
        const hrefId = href.match(/\/jobposting\/(\d{5,})/i);
        const $article = $anchor.closest('article[id^="article-"]');
        const articleId = ($article.attr('id') || '').trim();
        const articleMatch = articleId.match(/article-(\d{5,})/);
        const jobId = hrefId?.[1] ?? articleMatch?.[1] ?? null;

        const title = clean($anchor.find('.noctitle').first().text());
        const dateText = liText($anchor, 'li.date');
        const company = liText($anchor, 'li.business');
        const location = liText($anchor, 'li.location');
        const salaryRaw = liText($anchor, 'li.salary');
        const salary = salaryRaw ? salaryRaw.replace(/^salary\s*/i, '').trim() || null : null;
        const sourceRaw = liText($anchor, 'li.source');
        const jobNumber = sourceRaw ? (sourceRaw.match(/(\d{5,})/)?.[1] ?? null) : null;

        const flags: string[] = [];
        const telework = clean($anchor.find('.flag .telework').first().text());
        if (telework) flags.push(telework);
        const appMethod = clean($anchor.find('.flag .appmethod').first().text());
        if (appMethod) flags.push(appMethod);
        if ($anchor.find('.flag .new').length) flags.push('New');
        if ($anchor.find('.flag .postedonJB').length) flags.push('Posted on Job Bank');

        if (!jobId && !title) return;

        const job = emptyJobRecord();
        job.featureType = ctx.featureType;
        job.jobId = jobId;
        job.jobNumber = jobNumber;
        job.title = title;
        job.company = company;
        job.location = location;
        job.salary = salary;
        job.snippet = flags.length ? flags.join(', ') : null;
        job.postedText = dateText;
        job.postedAt = dateText ? toIsoDate(dateText) : null;
        job.jobUrl = jobId ? `${SITE_BASE}/jobsearch/jobposting/${jobId}` : '';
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
    const nextPage = page + 1;
    const links = $('a[href]');
    for (const el of links.toArray()) {
        const href = ($(el).attr('href') || '').replace(/&amp;/g, '&');
        const label = ($(el).text() || '').trim().toLowerCase();
        if (label === 'next' || label.includes('next page')) return true;
        const m = href.match(/[?&]page=(\d+)/);
        if (m && Number(m[1]) === nextPage) return true;
        if (m && Number(m[1]) > page) return true;
    }
    return false;
}

function definitionText($: cheerio.CheerioAPI, label: string): string | null {
    void label;
    void $;
    return null;
}

void definitionText;

/** Split a salary string into min/max/currency/period bits. */
export function parseSalaryBits(job: JobRecord): JobRecord {
    if (!job.salary) return job;
    const raw = job.salary;
    const nums = [...raw.matchAll(/\$?\s?([\d,]+(?:\.\d+)?)/g)]
        .map((m) => cleanNumber(m[1].replace(/,/g, '')))
        .filter((n): n is number => n !== null)
        // Drop bare years (e.g. "2026") that leak in from surrounding text.
        .filter((n) => n < 1900 || n > 2100 || raw.includes('$'));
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
    if (/\$|CAD/i.test(raw)) job.salaryCurrency = 'CAD';
    const low = raw.toLowerCase();
    if (low.includes('hour')) job.salaryPeriod = 'HOUR';
    else if (low.includes('annual') || low.includes('year') || low.includes('per annum') || low.includes('salary')) {
        // "Salary $X" without a unit on Job Bank search cards is hourly; only
        // treat explicit annual wording as YEAR.
        job.salaryPeriod = /annual|per annum|\/yr|\byear/i.test(raw) ? 'YEAR' : 'HOUR';
    } else if (low.includes('week')) job.salaryPeriod = 'WEEK';
    else if (low.includes('month')) job.salaryPeriod = 'MONTH';
    else if (low.includes('day')) job.salaryPeriod = 'DAY';
    else if (nums.length) job.salaryPeriod = 'HOUR';
    return job;
}

/**
 * Enrich a job row in place with its full posting-page record.
 * Fields that cannot be found stay null — the row is always returned.
 */
export function enrichFromJobPage(job: JobRecord, html: string): JobRecord {
    const $ = cheerio.load(html);

    job.detailsFetched = true;

    const h1 = clean($('h1.title [property="title"]').first().text() || $('h1.title').first().text());
    if (!job.title && h1) job.title = h1;

    const employerEl = $('.date-business .business').first().clone();
    employerEl.find('.wb-inv').remove();
    const employer = clean(employerEl.text());
    if (!job.company && employer) job.company = employer;

    const datePostedRaw = clean($('[property="datePosted"]').first().text());
    if (datePostedRaw) {
        const dateOnly = datePostedRaw.replace(/^posted on\s*/i, '').trim();
        if (!job.postedText) job.postedText = dateOnly || datePostedRaw;
        if (!job.postedAt && dateOnly) job.postedAt = toIsoDate(dateOnly);
    }

    const locality = clean($('[property="addressLocality"]').first().text());
    const region = clean($('[property="addressRegion"]').first().text());
    const street = clean($('[property="streetAddress"]').first().text());
    const postal = clean($('[property="postalCode"]').first().text());
    if (locality || region || street || postal) {
        if (!job.location && (locality || region)) {
            job.location = [locality, region].filter(Boolean).join(' ');
            if (locality && region && /^[A-Z]{2}$/.test(region)) {
                job.location = `${locality} (${region})`;
            }
        }
        const addrParts = [street, [locality, region].filter(Boolean).join(', '), postal].filter(Boolean);
        if (addrParts.length && !job.address) job.address = addrParts.join(', ');
    }

    const salaryScope = $('[property="baseSalary"]').first();
    if (salaryScope.length) {
        const minAttr = salaryScope.find('[property="minValue"]').first().attr('content');
        const maxAttr = salaryScope.find('[property="maxValue"]').first().attr('content');
        const minNum = cleanNumber(minAttr ?? salaryScope.find('[property="minValue"]').first().text());
        const maxNum = cleanNumber(maxAttr ?? salaryScope.find('[property="maxValue"]').first().text());
        if (minNum != null && !job.salaryMin) job.salaryMin = minNum;
        if (maxNum != null && !job.salaryMax) job.salaryMax = maxNum;
        else if (minNum != null && job.salaryMax == null && job.salaryMin != null) job.salaryMax = job.salaryMin;
        const unit = clean(salaryScope.find('[property="unitText"]').first().text());
        if (unit && !job.salaryPeriod) {
            const u = unit.toUpperCase();
            job.salaryPeriod = u === 'HOUR' ? 'HOUR' : u;
        }
        if (!job.salaryCurrency) job.salaryCurrency = 'CAD';
        if (!job.salary) {
            const salaryText = clean(salaryScope.parent().text());
            if (salaryText) {
                job.salary = salaryText.replace(/\s+/g, ' ').replace(/^salary\s*/i, '').trim() || null;
                parseSalaryBits(job);
            }
        }
        if (!job.salaryPeriod && job.salary) parseSalaryBits(job);
    }

    const workHours = clean($('[property="workHours"]').first().text() || $('[property="workHours"]').first().parent().text());
    if (workHours && !job.workHours) {
        const m = workHours.match(/(\d+\s*to\s*\d+\s*hours per week|\d+\s*hours per week)/i);
        job.workHours = m ? m[1] : workHours;
    }

    const employmentType = clean($('[property="employmentType"]').first().text());
    if (!job.employmentType && employmentType) {
        job.employmentType = normalizeEmploymentType(employmentType) ?? employmentType;
    }

    const shifts = clean($('[property="specialCommitments"]').first().text());
    if (shifts && !job.shifts) job.shifts = shifts;

    // Start date / vacancies live in icon list items without stable hooks.
    $('li').each((_, li) => {
        const text = clean($(li).text());
        if (!text) return;
        if (!job.startDate && /starts as soon as possible|^start date/i.test(text)) {
            job.startDate = text.replace(/^start date\s*/i, '').trim() || text;
        }
        if (!job.vacancies && /\d+\s+vacanc/i.test(text)) {
            job.vacancies = text.match(/(\d+\s+vacanc\w*)/i)?.[1] ?? text;
        }
    });

    const nocNo = clean($('.noc-no').first().text());
    if (nocNo && !job.nocCode) {
        job.nocCode = nocNo.replace(/^NOC\s*/i, '').trim() || null;
    }
    const nocTitle = clean($('.noc-title').first().text());
    if (nocTitle && !job.nocTitle) job.nocTitle = nocTitle;

    const descHtml = $('[property="description"]').first().html();
    const descText = htmlToText(descHtml);
    if (descText) job.descriptionText = descText;

    if (!job.jobId) {
        const m = html.match(/\/jobposting\/(\d{5,})/) || html.match(/jobid["'\s:=]+(\d{5,})/i);
        if (m) job.jobId = m[1];
    }
    if (!job.jobNumber) {
        const m = html.match(/Job number:?\s*(\d{5,})/i);
        if (m) job.jobNumber = m[1];
    }

    return job;
}

/**
 * Build a full job row from a posting page alone (Scrape-by-URL path).
 * Falls back to page metadata when the posting block is thin.
 */
export function parseJobPage(html: string, jobUrl: string, jobId: string | null): JobRecord {
    const job = emptyJobRecord();
    job.featureType = 'scrape_by_url';
    job.jobId = jobId;
    job.jobUrl = jobUrl;
    job.source = 'jobbank_job_page';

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
