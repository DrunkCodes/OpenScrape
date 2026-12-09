import type { FeatureType, JobRecord, SeekJobDetailResult, SeekSearchJob } from '../types.js';
import { cleanText, nowISO, toISO } from '../utils/fields.js';
import { absolutizeSeekUrl, buildJobUrl } from '../utils/url.js';
import { enrichJobFromDetail } from './detail.js';

export interface JobCardContext {
    baseUrl: string;
    featureType: FeatureType;
    searchQuery?: string | null;
    searchLocation?: string | null;
    searchCompany?: string | null;
    position?: number | null;
    includeRaw?: boolean;
    sourceUrl?: string | null;
}

function classificationLabels(job: SeekSearchJob): { classification: string | null; subClassification: string | null } {
    const first = job.classifications?.[0];
    return {
        classification: cleanText(first?.classification?.description ?? null),
        subClassification: cleanText(first?.subclassification?.description ?? null),
    };
}

function workplaceType(job: SeekSearchJob): string | null {
    return cleanText(job.workArrangements?.displayText ?? job.workArrangements?.data?.[0]?.label?.text ?? null);
}

function companyUrl(baseUrl: string, job: SeekSearchJob): string | null {
    return absolutizeSeekUrl(
        baseUrl,
        job.employer?.companyUrl ?? job.employer?.relativeCompanyUrl ?? null,
    );
}

export function jobFromSearchResult(job: SeekSearchJob, ctx: JobCardContext): JobRecord | null {
    const jobKey = job.id;
    if (!jobKey) return null;

    const { classification, subClassification } = classificationLabels(job);
    const jobUrl = buildJobUrl(ctx.baseUrl, jobKey);

    return {
        featureType: ctx.featureType,
        jobKey,
        title: cleanText(job.title ?? null),
        company: cleanText(job.companyName ?? job.advertiser?.description ?? job.employer?.name ?? null),
        companyUrl: companyUrl(ctx.baseUrl, job),
        companyLogo: job.branding?.serpLogoUrl ?? null,
        location: cleanText(job.locations?.map((l) => l.label).filter(Boolean).join(', ') ?? null),
        workplaceType: workplaceType(job),
        salary: cleanText(job.salaryLabel ?? null),
        jobTypes: Array.isArray(job.workTypes) ? job.workTypes.map(String) : [],
        snippet: cleanText(job.teaser ?? null),
        listedAtISO: toISO(job.listingDate ?? null),
        postedTimeAgo: cleanText(job.listingDateDisplay ?? null),
        applyUrl: null,
        jobUrl,
        descriptionText: null,
        descriptionHtml: null,
        classification,
        subClassification,
        bulletPoints: Array.isArray(job.bulletPoints) ? job.bulletPoints.map(String) : [],
        isFeatured: job.isFeatured ?? null,
        isSponsored: job.displayType === 'promoted' ? true : job.displayType ? false : null,
        advertiserId: job.advertiser?.id ?? null,
        employerId: job.employer?.id ?? null,
        roleId: cleanText(job.roleId ?? null),
        searchQuery: ctx.searchQuery ?? null,
        searchLocation: ctx.searchLocation ?? null,
        searchCompany: ctx.searchCompany ?? null,
        position: ctx.position ?? null,
        sourceUrl: ctx.sourceUrl ?? jobUrl,
        scrapedAt: nowISO(),
        raw: ctx.includeRaw ? { search: job } : undefined,
    };
}

export function jobFromDetail(
    detail: SeekJobDetailResult,
    jobKey: string,
    ctx: Omit<JobCardContext, 'position'> & { position?: number | null },
): JobRecord {
    const stub: SeekSearchJob = {
        id: jobKey,
        title: detail.job?.title,
        companyName: detail.job?.advertiser?.name ?? detail.companyProfile?.name,
        teaser: detail.job?.abstract,
        listingDate: detail.job?.listedAt?.dateTimeUtc,
        listingDateDisplay: detail.job?.listedAt?.label,
        workTypes: detail.job?.workTypes?.label ? [detail.job.workTypes.label] : [],
        locations: detail.job?.location?.label ? [{ label: detail.job.location.label }] : [],
        advertiser: detail.job?.advertiser,
        bulletPoints: detail.job?.products?.bullets,
        branding: detail.job?.products?.branding?.logo?.url
            ? { serpLogoUrl: detail.job.products.branding.logo.url }
            : undefined,
    };

    const base = jobFromSearchResult(stub, { ...ctx, position: ctx.position ?? null })!;
    return enrichJobFromDetail(base, detail, ctx.includeRaw);
}