import * as cheerio from 'cheerio';
import type { JobDatePosted, JobFilterOptions, JobRecord, MapJobContext, WwrFeedJob } from '../types.js';

const DAY_MS = 86_400_000;

function normalizeText(value: string | null | undefined): string {
    return (value ?? '').trim().toLowerCase();
}

function matchesKeyword(job: WwrFeedJob, keyword: string): boolean {
    const needle = normalizeText(keyword);
    if (!needle) return true;
    const haystacks = [job.title, job.company, job.location, job.category, job.descriptionText, ...(job.tags ?? [])];
    return haystacks.some((part) => normalizeText(String(part ?? '')).includes(needle));
}

function matchesPartial(value: string | null | undefined, filter: string): boolean {
    const needle = normalizeText(filter);
    if (!needle) return true;
    return normalizeText(value).includes(needle);
}

function dateCutoff(datePosted: JobDatePosted): number | null {
    const now = Date.now();
    switch (datePosted) {
        case 'day': return now - DAY_MS;
        case 'week': return now - DAY_MS * 7;
        case 'month': return now - DAY_MS * 30;
        default: return null;
    }
}

export function passesJobFilters(job: WwrFeedJob, filters: JobFilterOptions): boolean {
    if (filters.keyword && !matchesKeyword(job, filters.keyword)) return false;
    if (filters.company && !matchesPartial(job.company, filters.company)) return false;
    if (filters.location && !matchesPartial(job.location, filters.location)) return false;

    const cutoff = dateCutoff(filters.datePosted ?? 'any');
    if (cutoff != null) {
        if (!job.postedAt) return false;
        const posted = new Date(job.postedAt).getTime();
        if (!Number.isFinite(posted) || posted < cutoff) return false;
    }
    return true;
}

export function htmlToText(html: string | null | undefined): string | null {
    if (!html?.trim()) return null;
    const $ = cheerio.load(html);
    $('script, style').remove();
    const text = $.root().text().replace(/\s+/g, ' ').trim();
    return text || null;
}

export function mapFeedJob(job: WwrFeedJob, ctx: MapJobContext): JobRecord | null {
    if (!job.jobId || !job.jobUrl) return null;
    return {
        featureType: ctx.featureType,
        jobId: job.jobId,
        title: job.title,
        company: job.company,
        companyUrl: job.companyUrl,
        companyLogo: job.companyLogo,
        location: job.location,
        category: job.category,
        jobType: job.jobType,
        tags: job.tags ?? [],
        jobUrl: job.jobUrl,
        applyUrl: `${job.jobUrl}#apply`,
        descriptionText: job.descriptionText,
        descriptionHtml: job.descriptionHtml,
        postedAt: job.postedAt,
        detailsFetched: ctx.detailsFetched ?? false,
        searchQuery: ctx.searchQuery ?? null,
        searchCategory: ctx.searchCategory ?? null,
        sourceUrl: ctx.sourceUrl ?? null,
        position: ctx.position ?? null,
        scrapedAt: new Date().toISOString(),
    };
}
