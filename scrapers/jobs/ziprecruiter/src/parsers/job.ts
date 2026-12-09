import type { AppJobResult, FeatureType, JobExperienceLevel, JobRecord } from '../types.js';
import { cleanText, formatSalaryRange, nowISO, stripHtml, toISOFromString, toNumber } from '../utils/fields.js';
import { buildJobUrl } from '../utils/url.js';

const SENIORITY_LABELS: Record<JobExperienceLevel, string> = {
    internship: 'Internship',
    entry: 'Entry level',
    associate: 'Associate',
    mid_senior: 'Mid-Senior level',
    director: 'Director',
    executive: 'Executive',
};

const SENIORITY_PATTERNS: Array<{ level: JobExperienceLevel; re: RegExp }> = [
    { level: 'executive', re: /\b(executive|vp|chief|ceo|cto|cfo|president)\b/i },
    { level: 'director', re: /\b(director|head of)\b/i },
    { level: 'internship', re: /\b(intern(ship)?|co-?op)\b/i },
    { level: 'entry', re: /\b(entry[\s-]?level|junior|jr\.?|graduate|new grad)\b/i },
    { level: 'associate', re: /\bassociate\b/i },
    { level: 'mid_senior', re: /\b(mid[\s-]?level|senior|sr\.?|staff|lead)\b/i },
];

function inferSeniority(title: string | null): string | null {
    if (!title) return null;
    for (const { level, re } of SENIORITY_PATTERNS) {
        if (re.test(title)) return SENIORITY_LABELS[level];
    }
    return null;
}

export interface JobCardContext {
    featureType: FeatureType;
    searchQuery?: string | null;
    searchLocation?: string | null;
    searchCompany?: string | null;
    position?: number | null;
    totalJobsCount?: number | null;
    includeRaw?: boolean;
    sourceUrl?: string | null;
    fetchFullDescription?: boolean;
}

function formatLocation(job: AppJobResult): string | null {
    const parts = [job.job_city, job.job_state, job.job_country].map((v) => cleanText(v ?? null)).filter(Boolean);
    return parts.length ? parts.join(', ') : null;
}

function formatEmploymentType(value: string | null | undefined): string | null {
    if (!value) return null;
    return cleanText(value.replace(/_/g, ' '));
}

function workplaceFromJob(job: AppJobResult): string | null {
    const remote = cleanText(String(job.remote_type ?? ''));
    if (remote) return remote;
    if (job.job_country && !job.job_city) return 'Remote';
    return null;
}

function payPeriod(interval: string | null | undefined): string | null {
    if (!interval) return null;
    if (interval === 'annual') return 'year';
    return interval;
}

function postedAgo(job: AppJobResult): string | null {
    const age = toNumber(job.job_age);
    if (age === null) return null;
    if (age === 0) return 'Today';
    if (age === 1) return '1 day ago';
    return `${age} days ago`;
}

export function jobFromApiResult(job: AppJobResult, ctx: JobCardContext): JobRecord | null {
    const listingKey = cleanText(job.listing_key ?? null);
    if (!listingKey) return null;

    const title = cleanText(job.name ?? null);
    const company = cleanText(job.hiring_company?.name ?? null);
    const companyUrl = cleanText(job.hiring_company?.company_url ?? null);
    const companyLogo = cleanText(job.hiring_company?.logo_url ?? null);
    const payMin = toNumber(job.compensation_min);
    const payMax = toNumber(job.compensation_max);
    const payCurrency = cleanText(job.compensation_currency ?? 'USD');
    const payPeriodValue = payPeriod(job.compensation_interval ?? null);
    const descriptionText = ctx.fetchFullDescription
        ? stripHtml(job.job_description ?? null)
        : stripHtml(job.job_description ?? null);
    const jobUrl = cleanText(job.url ?? null) ?? buildJobUrl(listingKey);

    return {
        featureType: ctx.featureType,
        listingKey,
        title,
        company,
        companyUrl,
        companyLogo,
        location: formatLocation(job),
        city: cleanText(job.job_city ?? null),
        state: cleanText(job.job_state ?? null),
        country: cleanText(job.job_country ?? null),
        workplaceType: workplaceFromJob(job),
        isRemote: typeof job.is_remote === 'boolean' ? job.is_remote : null,
        benefits: cleanText(typeof job.benefits === 'string' ? job.benefits : null),
        salary: formatSalaryRange(payMin, payMax, payCurrency, payPeriodValue),
        payMin,
        payMax,
        payCurrency,
        payPeriod: payPeriodValue,
        employmentType: formatEmploymentType(job.employment_type ?? null),
        jobTypes: job.employment_type ? [formatEmploymentType(job.employment_type)!] : [],
        snippet: cleanText(job.snippet ?? null) ?? stripHtml(job.job_description ?? null)?.slice(0, 280) ?? null,
        listedAtISO: toISOFromString(job.posted_time ?? null),
        postedTimeAgo: postedAgo(job),
        ageInDays: toNumber(job.job_age),
        applyUrl: cleanText(job.apply_url ?? null),
        jobUrl,
        descriptionText,
        descriptionHtml: ctx.fetchFullDescription ? cleanText(job.job_description ?? null) : null,
        industry: cleanText(job.industry_name ?? null),
        seniorityLevel: inferSeniority(title),
        educationLevel: null,
        listingType: cleanText(job.buyer_type ?? null),
        zipApply: typeof job.zipapply === 'boolean' ? job.zipapply : null,
        sponsored: typeof job.sponsored === 'boolean' ? job.sponsored : null,
        searchQuery: ctx.searchQuery ?? null,
        searchLocation: ctx.searchLocation ?? null,
        searchCompany: ctx.searchCompany ?? null,
        position: ctx.position ?? null,
        totalJobsCount: ctx.totalJobsCount ?? null,
        sourceUrl: ctx.sourceUrl ?? jobUrl,
        scrapedAt: nowISO(),
        raw: ctx.includeRaw ? { job } : undefined,
    };
}