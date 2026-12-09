import * as cheerio from 'cheerio';
import type {
    JobDatePosted,
    JobFilterOptions,
    JobRecord,
    MapJobContext,
    ReedJobDetails,
    ReedSearchJob,
} from '../types.js';
import { buildCompanyUrl, buildJobUrl, buildLogoUrl } from '../utils/url.js';
import { enrichJobRecord } from './detail.js';

const SALARY_PERIOD: Record<number, string> = {
    1: 'per hour',
    2: 'per day',
    3: 'per week',
    4: 'per month',
    5: 'per annum',
};

const JOB_TYPE_LABEL: Record<number, string> = {
    1: 'permanent',
    2: 'contract',
    3: 'temporary',
};

const DAY_MS = 86_400_000;

function normalizeText(value: string | null | undefined): string {
    return (value ?? '').trim().toLowerCase();
}

function matchesPartial(value: string | null | undefined, filter: string): boolean {
    const needle = normalizeText(filter);
    if (!needle) return true;
    return normalizeText(value).includes(needle);
}

function dateCutoff(datePosted: JobDatePosted): number | null {
    const now = Date.now();
    switch (datePosted) {
        case 'day':
            return now - DAY_MS;
        case 'week':
            return now - DAY_MS * 7;
        case 'month':
            return now - DAY_MS * 30;
        default:
            return null;
    }
}

export function formatSalary(
    min: number | null,
    max: number | null,
    periodId?: number | null,
): string | null {
    if (min == null && max == null) return null;
    const period = periodId ? SALARY_PERIOD[periodId] ?? null : null;
    const fmt = (value: number) => `£${value.toLocaleString('en-GB')}`;
    let range: string;
    if (min != null && max != null) range = `${fmt(min)} - ${fmt(max)}`;
    else if (min != null) range = `${fmt(min)}+`;
    else range = `Up to ${fmt(max!)}`;
    return period ? `${range} ${period}` : range;
}

export function passesJobFilters(job: ReedSearchJob, filters: JobFilterOptions): boolean {
    const detail = job.jobDetail;
    if (filters.keyword) {
        const needle = normalizeText(filters.keyword);
        const haystacks = [
            detail.jobTitle,
            job.profileName,
            detail.ouName,
            detail.jobDescriptionSnippet,
            detail.taxonomyLevel1,
            detail.taxonomyLevel2,
        ];
        if (!haystacks.some((part) => normalizeText(String(part ?? '')).includes(needle))) {
            return false;
        }
    }

    if (filters.title && !matchesPartial(detail.jobTitle, filters.title)) return false;
    if (filters.company && !matchesPartial(job.profileName ?? detail.ouName, filters.company)) return false;

    const cutoff = dateCutoff(filters.datePosted ?? 'any');
    if (cutoff != null) {
        const posted = Date.parse(detail.displayDate ?? detail.dateCreated ?? '');
        if (!Number.isFinite(posted) || posted < cutoff) return false;
    }

    return true;
}

export function mapSearchJob(job: ReedSearchJob, ctx: MapJobContext): JobRecord | null {
    const detail = job.jobDetail;
    const jobId = String(detail.jobId ?? '').trim();
    if (!jobId) return null;

    const salaryMin = positiveNumber(detail.salaryFrom);
    const salaryMax = positiveNumber(detail.salaryTo);
    const jobPath = job.url ?? `/jobs/job/${jobId}`;
    const companyPath = job.ouUrl ?? (job.profileUrl ? `/jobs/${job.profileUrl}` : null);

    const record: JobRecord = {
        featureType: ctx.featureType,
        jobId,
        title: detail.jobTitle ?? null,
        company: job.profileName ?? detail.ouName ?? null,
        companyId: detail.profileId ?? null,
        companyUrl: buildCompanyUrl(companyPath),
        companyLogo: buildLogoUrl(job.logoImage),
        location: detail.displayLocationName ?? null,
        county: detail.countyLocation ?? null,
        region: null,
        country: 'United Kingdom',
        remoteWorkingOption: detail.remoteWorkingOption ?? null,
        isRemote: normalizeRemote(detail.remoteWorkingOption),
        salary: formatSalary(salaryMin, salaryMax, detail.salaryType),
        salaryMin,
        salaryMax,
        salaryPeriod: detail.salaryType ? SALARY_PERIOD[detail.salaryType] ?? null : null,
        employmentType: JOB_TYPE_LABEL[detail.jobType ?? 0] ?? null,
        contractType: JOB_TYPE_LABEL[detail.jobType ?? 0] ?? null,
        isFullTime: detail.isFullTime ?? null,
        isPartTime: detail.isPartTime ?? null,
        isGraduate: null,
        isEasyApply: detail.isEasyApply ?? null,
        isPromoted: detail.isPromoted ?? null,
        isFeatured: detail.isTopJob ?? null,
        isAgency: null,
        isDirectEmployer: null,
        sector: detail.taxonomyLevel1 ?? null,
        parentSector: detail.taxonomyLevel2 ?? null,
        taxonomy: [detail.taxonomyLevel1, detail.taxonomyLevel2].filter(Boolean).join(' / ') || null,
        snippet: detail.jobDescriptionSnippet ?? null,
        postedAt: detail.displayDate ?? detail.dateCreated ?? null,
        updatedAt: detail.dateUpdated ?? null,
        expiresAt: detail.expiryDate ?? null,
        descriptionText: detail.jobDescriptionSnippet ?? null,
        descriptionHtml: null,
        applyUrl: detail.externalUrl ?? null,
        jobUrl: buildJobUrl(jobPath),
        totalResultsCount: ctx.totalResultsCount ?? null,
        searchQuery: ctx.searchQuery ?? null,
        searchLocation: ctx.searchLocation ?? null,
        searchCompany: ctx.searchCompany ?? null,
        sourceUrl: ctx.sourceUrl ?? buildJobUrl(jobPath),
        position: ctx.position ?? null,
        scrapedAt: new Date().toISOString(),
    };

    if (ctx.includeRaw) {
        record.raw = { search: job };
    }

    return record;
}

export function mapDetailJob(
    detail: ReedJobDetails,
    ctx: MapJobContext,
    fallback?: JobRecord | null,
): JobRecord | null {
    const jobId = String(detail.id ?? '').trim();
    if (!jobId) return null;

    const owner = detail.jobOwner;
    const location = detail.jobLocation;
    const salary = detail.jobSalary;
    const salaryMin = positiveNumber(salary?.from);
    const salaryMax = positiveNumber(salary?.to);

    const record: JobRecord = {
        featureType: ctx.featureType,
        jobId,
        title: detail.title ?? fallback?.title ?? null,
        company: owner?.profileName ?? owner?.ouName ?? fallback?.company ?? null,
        companyId: owner?.profileId ?? fallback?.companyId ?? null,
        companyUrl: buildCompanyUrl(owner?.profileUrl ?? owner?.companyProfileUrl ?? null),
        companyLogo: buildLogoUrl(owner?.profileLogoImage ?? null),
        location: location?.locationName ?? fallback?.location ?? null,
        county: location?.countyName ?? fallback?.county ?? null,
        region: location?.regionName ?? fallback?.region ?? null,
        country: location?.countryName ?? fallback?.country ?? 'United Kingdom',
        remoteWorkingOption: location?.workingOption ?? location?.inferredJobLocationType ?? fallback?.remoteWorkingOption ?? null,
        isRemote: location?.isRemoteJob ?? fallback?.isRemote ?? null,
        salary: salary?.displaySalary ?? fallback?.salary ?? formatSalary(salaryMin, salaryMax, salary?.type?.id),
        salaryMin: salaryMin ?? fallback?.salaryMin ?? null,
        salaryMax: salaryMax ?? fallback?.salaryMax ?? null,
        salaryPeriod: salary?.type?.name ?? fallback?.salaryPeriod ?? null,
        employmentType: buildEmploymentType(detail) ?? fallback?.employmentType ?? null,
        contractType: detail.jobContractType?.name ?? fallback?.contractType ?? null,
        isFullTime: detail.jobEmploymentHours?.isFullTime ?? fallback?.isFullTime ?? null,
        isPartTime: detail.jobEmploymentHours?.isPartTime ?? fallback?.isPartTime ?? null,
        isGraduate: detail.isGraduate ?? fallback?.isGraduate ?? null,
        isEasyApply: detail.isEasyApply ?? fallback?.isEasyApply ?? null,
        isPromoted: fallback?.isPromoted ?? null,
        isFeatured: fallback?.isFeatured ?? null,
        isAgency: detail.isAgency ?? fallback?.isAgency ?? null,
        isDirectEmployer: detail.isEmployer ?? fallback?.isDirectEmployer ?? null,
        sector: detail.jobSector?.name ?? fallback?.sector ?? null,
        parentSector: detail.jobSector?.parentName ?? fallback?.parentSector ?? null,
        taxonomy: detail.taxonomy ?? fallback?.taxonomy ?? null,
        snippet: fallback?.snippet ?? htmlToText(detail.description)?.slice(0, 280) ?? null,
        postedAt: detail.displayDate ?? detail.createdDate ?? fallback?.postedAt ?? null,
        updatedAt: detail.updatedDate ?? fallback?.updatedAt ?? null,
        expiresAt: detail.expiryDate ?? fallback?.expiresAt ?? null,
        descriptionHtml: detail.description ?? fallback?.descriptionHtml ?? null,
        descriptionText: htmlToText(detail.description) ?? fallback?.descriptionText ?? null,
        applyUrl: fallback?.applyUrl ?? null,
        jobUrl: fallback?.jobUrl ?? buildJobUrl(jobId, detail.title),
        totalResultsCount: ctx.totalResultsCount ?? fallback?.totalResultsCount ?? null,
        searchQuery: ctx.searchQuery ?? fallback?.searchQuery ?? null,
        searchLocation: ctx.searchLocation ?? fallback?.searchLocation ?? null,
        searchCompany: ctx.searchCompany ?? fallback?.searchCompany ?? null,
        sourceUrl: ctx.sourceUrl ?? fallback?.sourceUrl ?? buildJobUrl(jobId, detail.title),
        position: ctx.position ?? fallback?.position ?? null,
        scrapedAt: new Date().toISOString(),
    };

    if (ctx.includeRaw) {
        record.raw = { detail };
    }

    return record.title || record.company || record.descriptionText ? record : null;
}

export function enrichJobFromDetailHtml(
    record: JobRecord,
    html: string,
    includeRaw: boolean,
): JobRecord {
    const $ = cheerio.load(html);
    const script = $('#__NEXT_DATA__').html();
    if (!script) return record;

    try {
        const pageProps = JSON.parse(script).props?.pageProps;
        const detail = pageProps?.consolidatedJobDetails?.jobDetails;
        if (!detail) return record;
        return enrichJobRecord(record, detail, includeRaw);
    } catch {
        return record;
    }
}

function positiveNumber(value: unknown): number | null {
    const num = Number(value);
    if (!Number.isFinite(num) || num <= 0) return null;
    return num;
}

function normalizeRemote(value: string | null | undefined): boolean | null {
    if (!value) return null;
    return value.toLowerCase() === 'remote';
}

function buildEmploymentType(detail: ReedJobDetails): string | null {
    const types: string[] = [];
    if (detail.isPermanent) types.push('permanent');
    if (detail.isContract) types.push('contract');
    if (detail.isTemp) types.push('temporary');
    return types.length ? types.join(', ') : detail.jobContractType?.name ?? null;
}

function htmlToText(html: string | null | undefined): string | null {
    if (!html?.trim()) return null;
    const $ = cheerio.load(html);
    $('script, style').remove();
    const text = $.root().text().replace(/\s+/g, ' ').trim();
    return text || null;
}