import type { JobDetailPayload, JobRecord, JobSearchFilters, JobType } from '../types.js';
import { cleanText, nowISO } from '../utils/fields.js';

const BASE_URL = 'https://www.glassdoor.com';

const JOB_TYPE_MAP: Record<JobType, string> = {
    full_time: 'fulltime',
    part_time: 'parttime',
    contract: 'contract',
    temporary: 'temporary',
    internship: 'internship',
};

interface GraphqlJobListing {
    jobview?: {
        header?: Record<string, unknown>;
        job?: Record<string, unknown>;
        overview?: Record<string, unknown>;
    };
}

function toNumber(value: unknown): number | null {
    if (typeof value === 'number' && Number.isFinite(value)) return value;
    if (typeof value === 'string' && value.trim()) {
        const parsed = Number(value);
        return Number.isFinite(parsed) ? parsed : null;
    }
    return null;
}

function postedAtFromAge(ageInDays: number | null): string | null {
    if (ageInDays == null || ageInDays < 0) return null;
    const date = new Date();
    date.setDate(date.getDate() - ageInDays);
    return date.toISOString().slice(0, 10);
}

export function postedTimeAgoFromAge(ageInDays: number | null): string | null {
    if (ageInDays == null || ageInDays < 0) return null;
    if (ageInDays === 0) return 'Today';
    if (ageInDays === 1) return '1 day ago';
    if (ageInDays < 7) return `${ageInDays} days ago`;
    if (ageInDays < 30) {
        const weeks = Math.floor(ageInDays / 7);
        return weeks === 1 ? '1 week ago' : `${weeks} weeks ago`;
    }
    if (ageInDays < 365) {
        const months = Math.floor(ageInDays / 30);
        return months === 1 ? '1 month ago' : `${months} months ago`;
    }
    const years = Math.floor(ageInDays / 365);
    return years === 1 ? '1 year ago' : `${years} years ago`;
}

function buildAbsoluteUrl(link: string | null): string | null {
    if (!link?.trim()) return null;
    return link.startsWith('http') ? link : `${BASE_URL}${link}`;
}

function inferIsRemote(locationName: string | null): boolean | null {
    if (!locationName) return null;
    if (/\bremote\b/i.test(locationName)) return true;
    if (/\bhybrid\b/i.test(locationName)) return false;
    return false;
}

interface HeaderEnrichment {
    companyId: number | null;
    companyShortName: string | null;
    divisionEmployerName: string | null;
    locationId: number | null;
    applyUrl: string | null;
    seoUrl: string | null;
    salarySource: string | null;
    jobTitleId: number | null;
    occupationCategory: string | null;
    occupationCategoryId: number | null;
    advertiserType: string | null;
    sponsorshipLevel: number | null;
}

function extractHeaderEnrichment(
    header: Record<string, unknown>,
    job: Record<string, unknown>,
    overview: Record<string, unknown>,
): HeaderEnrichment {
    const employer = header.employer as Record<string, unknown> | undefined;
    const jobLink = typeof header.jobLink === 'string' ? header.jobLink : null;

    return {
        companyId: toNumber(employer?.id),
        companyShortName: cleanText(
            (typeof overview.shortName === 'string' && overview.shortName) ||
                (typeof employer?.shortName === 'string' ? employer.shortName : null),
        ),
        divisionEmployerName: cleanText(
            typeof header.divisionEmployerName === 'string' ? header.divisionEmployerName : null,
        ),
        locationId: toNumber(header.locId),
        applyUrl: buildAbsoluteUrl(jobLink),
        seoUrl: buildAbsoluteUrl(jobLink),
        salarySource: typeof header.salarySource === 'string' ? header.salarySource : null,
        jobTitleId: toNumber(job.jobTitleId),
        occupationCategory: cleanText(typeof header.goc === 'string' ? header.goc : null),
        occupationCategoryId: toNumber(header.gocId),
        advertiserType: typeof header.advertiserType === 'string' ? header.advertiserType : null,
        sponsorshipLevel: toNumber(header.adOrderSponsorshipLevel),
    };
}

function parsePay(header: Record<string, unknown>): PayRange | null {
    const adjusted = header.payPeriodAdjustedPay as Record<string, unknown> | undefined;
    if (!adjusted) return null;

    const min = toNumber(adjusted.p10);
    const median = toNumber(adjusted.p50);
    const max = toNumber(adjusted.p90);
    if (min == null && median == null && max == null) return null;

    return {
        min,
        max,
        median,
        currency: typeof header.payCurrency === 'string' ? header.payCurrency : null,
        period: typeof header.payPeriod === 'string' ? header.payPeriod : null,
        source: typeof header.salarySource === 'string' ? header.salarySource : null,
    };
}

interface PayRange {
    min: number | null;
    max: number | null;
    median: number | null;
    currency: string | null;
    period: string | null;
    source: string | null;
}

export function formatSalary(pay: PayRange | null): string | null {
    if (!pay) return null;
    const currency = pay.currency ?? 'USD';
    const period = pay.period ? pay.period.toLowerCase() : '';
    if (pay.min != null && pay.max != null && pay.min !== pay.max) {
        return `${currency} ${pay.min}-${pay.max} ${period}`.trim();
    }
    if (pay.median != null) return `${currency} ${pay.median} ${period}`.trim();
    if (pay.min != null) return `${currency} ${pay.min} ${period}`.trim();
    return null;
}

function buildJobUrl(listingId: string | number): string {
    return `${BASE_URL}/job-listing/j?jl=${listingId}`;
}

export function stripHtml(html: string): string {
    return html
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/p>/gi, '\n')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&#39;/g, "'")
        .replace(/&quot;/g, '"')
        .replace(/\s+/g, ' ')
        .trim();
}

export function jobListingToRecord(
    listing: GraphqlJobListing,
    options: {
        includeRaw?: boolean;
        searchQuery?: string | null;
        searchLocation?: string | null;
        position?: number | null;
        totalJobsCount?: number | null;
        sourceUrl?: string | null;
        descriptionOverride?: string | null;
    },
): JobRecord | null {
    const jobview = listing.jobview;
    if (!jobview?.job || !jobview.header) return null;

    const header = jobview.header;
    const job = jobview.job;
    const overview = jobview.overview ?? {};
    const listingId = job.listingId;
    if (listingId == null) return null;

    const jobId = String(listingId);
    const enrichment = extractHeaderEnrichment(header, job, overview);
    const ageInDays = toNumber(header.ageInDays);
    const location = cleanText(typeof header.locationName === 'string' ? header.locationName : null);
    const descriptionHtml =
        options.descriptionOverride ??
        (typeof job.description === 'string' && job.description.trim() ? job.description : null);

    const title =
        cleanText(
            (typeof header.jobTitleText === 'string' && header.jobTitleText) ||
                (typeof job.jobTitleText === 'string' ? job.jobTitleText : null),
        );

    const employer = header.employer as Record<string, unknown> | undefined;
    const company = cleanText(
        (typeof header.employerNameFromSearch === 'string' && header.employerNameFromSearch) ||
            (typeof employer?.name === 'string' ? employer.name : null),
    );

    const pay = parsePay(header);

    return {
        featureType: 'job',
        jobId,
        title,
        company,
        companyId: enrichment.companyId,
        companyShortName: enrichment.companyShortName,
        companyUrl:
            enrichment.companyId && enrichment.companyId > 0
                ? `${BASE_URL}/Overview/W-EI_IE${enrichment.companyId}.htm`
                : null,
        companyLogo: typeof overview.squareLogoUrl === 'string' ? overview.squareLogoUrl : null,
        companyRating: toNumber(header.rating),
        divisionEmployerName: enrichment.divisionEmployerName,
        location,
        locationId: enrichment.locationId,
        isRemote: inferIsRemote(location),
        jobUrl: buildJobUrl(jobId),
        applyUrl: enrichment.applyUrl,
        seoUrl: enrichment.seoUrl,
        salary: formatSalary(pay),
        salarySource: enrichment.salarySource ?? pay?.source ?? null,
        payMin: pay?.min ?? null,
        payMax: pay?.max ?? null,
        payMedian: pay?.median ?? null,
        payCurrency: pay?.currency ?? null,
        payPeriod: pay?.period ?? null,
        jobTitleId: enrichment.jobTitleId,
        occupationCategory: enrichment.occupationCategory,
        occupationCategoryId: enrichment.occupationCategoryId,
        advertiserType: enrichment.advertiserType,
        sponsorshipLevel: enrichment.sponsorshipLevel,
        ageInDays,
        postedAt: postedAtFromAge(ageInDays),
        postedTimeAgo: postedTimeAgoFromAge(ageInDays),
        easyApply: typeof header.easyApply === 'boolean' ? header.easyApply : null,
        isSponsored: typeof header.sponsored === 'boolean' ? header.sponsored : null,
        descriptionText: descriptionHtml ? stripHtml(descriptionHtml) : null,
        descriptionHtml,
        totalJobsCount: options.totalJobsCount ?? null,
        searchQuery: options.searchQuery ?? null,
        searchLocation: options.searchLocation ?? null,
        position: options.position ?? null,
        sourceUrl: options.sourceUrl ?? null,
        scrapedAt: nowISO(),
        raw: options.includeRaw ? (listing as Record<string, unknown>) : undefined,
    };
}

export function parseJobDetailResponse(data: Record<string, unknown>): JobDetailPayload | null {
    const jobview = data.jobview as Record<string, unknown> | undefined;
    if (!jobview) return null;

    const job = (jobview.job as Record<string, unknown> | undefined) ?? {};
    const header = (jobview.header as Record<string, unknown> | undefined) ?? {};
    const overview = (jobview.overview as Record<string, unknown> | undefined) ?? {};
    const descriptionHtml =
        typeof job.description === 'string' && job.description.trim() ? job.description : null;
    const enrichment = extractHeaderEnrichment(header, job, overview);

    return {
        descriptionHtml,
        title: cleanText(
            (typeof header.jobTitleText === 'string' && header.jobTitleText) ||
                (typeof job.jobTitleText === 'string' ? job.jobTitleText : null),
        ),
        company: cleanText(
            typeof header.employerNameFromSearch === 'string' ? header.employerNameFromSearch : null,
        ),
        companyId: enrichment.companyId,
        companyShortName: enrichment.companyShortName,
        location: cleanText(typeof header.locationName === 'string' ? header.locationName : null),
        locationId: enrichment.locationId,
        applyUrl: enrichment.applyUrl,
        salarySource: enrichment.salarySource,
        divisionEmployerName: enrichment.divisionEmployerName,
        jobTitleId: enrichment.jobTitleId,
        occupationCategory: enrichment.occupationCategory,
        occupationCategoryId: enrichment.occupationCategoryId,
        advertiserType: enrichment.advertiserType,
        sponsorshipLevel: enrichment.sponsorshipLevel,
        raw: jobview,
    };
}

function coalesce<T>(primary: T | null | undefined, fallback: T | null): T | null {
    return primary ?? fallback;
}

export function mergeJobDetail(record: JobRecord, detail: JobDetailPayload): JobRecord {
    const descriptionHtml = detail.descriptionHtml ?? record.descriptionHtml;
    const location = coalesce(detail.location, record.location);
    const companyId = coalesce(detail.companyId, record.companyId);

    return {
        ...record,
        title: coalesce(detail.title, record.title),
        company: coalesce(detail.company, record.company),
        companyId,
        companyShortName: coalesce(detail.companyShortName, record.companyShortName),
        companyUrl:
            companyId && companyId > 0 ? `${BASE_URL}/Overview/W-EI_IE${companyId}.htm` : record.companyUrl,
        divisionEmployerName: coalesce(detail.divisionEmployerName, record.divisionEmployerName),
        location,
        locationId: coalesce(detail.locationId, record.locationId),
        isRemote: inferIsRemote(location) ?? record.isRemote,
        applyUrl: coalesce(detail.applyUrl, record.applyUrl),
        salarySource: coalesce(detail.salarySource, record.salarySource),
        jobTitleId: coalesce(detail.jobTitleId, record.jobTitleId),
        occupationCategory: coalesce(detail.occupationCategory, record.occupationCategory),
        occupationCategoryId: coalesce(detail.occupationCategoryId, record.occupationCategoryId),
        advertiserType: coalesce(detail.advertiserType, record.advertiserType),
        sponsorshipLevel: coalesce(detail.sponsorshipLevel, record.sponsorshipLevel),
        descriptionHtml,
        descriptionText: descriptionHtml ? stripHtml(descriptionHtml) : record.descriptionText,
    };
}

export function buildFilterParams(filters: JobSearchFilters): Array<{ filterKey: string; values: string }> {
    const params: Array<{ filterKey: string; values: string }> = [];

    if (filters.easyApply) {
        params.push({ filterKey: 'applicationType', values: '1' });
    }
    if (filters.daysOld && filters.daysOld > 0) {
        params.push({ filterKey: 'fromAge', values: String(Math.max(1, Math.floor(filters.daysOld))) });
    }
    if (filters.minRating != null && filters.minRating > 0) {
        params.push({ filterKey: 'minRating', values: String(filters.minRating) });
    }
    if (filters.employerSizes) {
        params.push({ filterKey: 'employerSizes', values: filters.employerSizes });
    }
    if (filters.jobTypes?.length) {
        const mapped = filters.jobTypes.map((t) => JOB_TYPE_MAP[t]).filter(Boolean);
        if (mapped.length) params.push({ filterKey: 'jobType', values: mapped.join(',') });
    }
    if (filters.urlParams?.length) {
        for (const item of filters.urlParams) {
            if (item.key && item.value) params.push({ filterKey: item.key, values: item.value });
        }
    }

    return params;
}

export function mapLocationType(code: string): 'CITY' | 'STATE' | 'COUNTRY' {
    if (code === 'C') return 'CITY';
    if (code === 'S') return 'STATE';
    if (code === 'N') return 'COUNTRY';
    return 'CITY';
}

export function remoteLocation(): { locationId: number; locationType: 'STATE' } {
    return { locationId: 11047, locationType: 'STATE' };
}

export const DATE_POSTED_DAYS: Record<string, number | null> = {
    any: null,
    month: 30,
    week: 7,
    day: 1,
};