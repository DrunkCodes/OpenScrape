import type { GreenhouseBoardJob, JobDatePosted, JobFilterOptions, JobRecord, MapJobContext } from '../types.js';

const DAY_MS = 86_400_000;

function normalizeText(value: string | null | undefined): string {
    return (value ?? '').trim().toLowerCase();
}

function matchesKeyword(job: GreenhouseBoardJob, keyword: string): boolean {
    const needle = normalizeText(keyword);
    if (!needle) return true;
    const haystacks = [
        job.title,
        job.company,
        job.location,
        job.descriptionText,
        ...job.departments,
        ...job.offices,
    ];
    return haystacks.some((part) => normalizeText(String(part ?? '')).includes(needle));
}

function matchesPartial(value: string | null | undefined, filter: string): boolean {
    const needle = normalizeText(filter);
    if (!needle) return true;
    return normalizeText(value).includes(needle);
}

function matchesAny(values: string[], filter: string): boolean {
    const needle = normalizeText(filter);
    if (!needle) return true;
    return values.some((v) => normalizeText(v).includes(needle));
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

export function passesJobFilters(job: GreenhouseBoardJob, filters: JobFilterOptions): boolean {
    if (filters.keyword && !matchesKeyword(job, filters.keyword)) return false;
    if (filters.location && !matchesPartial(job.location, filters.location)) return false;
    if (filters.department && !matchesAny(job.departments, filters.department)) return false;

    const cutoff = dateCutoff(filters.datePosted ?? 'any');
    if (cutoff != null) {
        if (!job.postedAt) return false;
        const posted = new Date(job.postedAt).getTime();
        if (!Number.isFinite(posted) || posted < cutoff) return false;
    }
    return true;
}

export function mapBoardJob(job: GreenhouseBoardJob, ctx: MapJobContext): JobRecord | null {
    if (!job.jobId || !job.jobUrl) return null;
    return {
        featureType: ctx.featureType,
        jobId: job.jobId,
        boardToken: job.boardToken,
        title: job.title,
        company: job.company,
        companyUrl: `https://boards.greenhouse.io/${job.boardToken}`,
        location: job.location,
        departments: job.departments ?? [],
        offices: job.offices ?? [],
        jobUrl: job.jobUrl,
        applyUrl: job.applyUrl ?? `${job.jobUrl}#app`,
        descriptionText: job.descriptionText,
        descriptionHtml: job.descriptionHtml,
        postedAt: job.postedAt,
        updatedAt: job.updatedAt,
        detailsFetched: ctx.detailsFetched ?? false,
        searchQuery: ctx.searchQuery ?? null,
        searchBoard: ctx.searchBoard ?? null,
        sourceUrl: ctx.sourceUrl ?? null,
        position: ctx.position ?? null,
        scrapedAt: new Date().toISOString(),
    };
}
