import type { JobDatePosted, JobFilterOptions, JobRecord, LeverBoardJob, MapJobContext } from '../types.js';

const DAY_MS = 86_400_000;

function normalizeText(value: string | null | undefined): string {
    return (value ?? '').trim().toLowerCase();
}

function matchesKeyword(job: LeverBoardJob, keyword: string): boolean {
    const needle = normalizeText(keyword);
    if (!needle) return true;
    const haystacks = [
        job.title,
        job.company,
        job.location,
        job.department,
        job.team,
        job.commitment,
        job.descriptionText,
        ...job.allLocations,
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

export function passesJobFilters(job: LeverBoardJob, filters: JobFilterOptions): boolean {
    if (filters.keyword && !matchesKeyword(job, filters.keyword)) return false;
    if (filters.location) {
        const locHit =
            matchesPartial(job.location, filters.location) ||
            matchesAny(job.allLocations, filters.location);
        if (!locHit) return false;
    }
    if (filters.department) {
        const deptHit =
            matchesPartial(job.department, filters.department) ||
            matchesPartial(job.team, filters.department);
        if (!deptHit) return false;
    }
    if (filters.remoteOnly && normalizeText(job.workplaceType) !== 'remote') return false;

    const cutoff = dateCutoff(filters.datePosted ?? 'any');
    if (cutoff != null) {
        if (!job.postedAt) return false;
        const posted = new Date(job.postedAt).getTime();
        if (!Number.isFinite(posted) || posted < cutoff) return false;
    }
    return true;
}

export function mapBoardJob(job: LeverBoardJob, ctx: MapJobContext): JobRecord | null {
    if (!job.jobId || !job.jobUrl) return null;
    const slug = job.companySlug || null;
    return {
        featureType: ctx.featureType,
        jobId: job.jobId,
        companySlug: slug,
        title: job.title,
        company: job.company,
        companyUrl: slug ? `https://jobs.lever.co/${slug}` : null,
        location: job.location,
        allLocations: job.allLocations ?? [],
        department: job.department,
        team: job.team,
        commitment: job.commitment,
        workplaceType: job.workplaceType,
        country: job.country,
        jobUrl: job.jobUrl,
        applyUrl: job.applyUrl ?? `${job.jobUrl}/apply`,
        descriptionText: job.descriptionText,
        descriptionHtml: job.descriptionHtml,
        postedAt: job.postedAt,
        detailsFetched: ctx.detailsFetched ?? false,
        searchQuery: ctx.searchQuery ?? null,
        searchCompany: ctx.searchCompany ?? null,
        sourceUrl: ctx.sourceUrl ?? null,
        position: ctx.position ?? null,
        scrapedAt: new Date().toISOString(),
    };
}
