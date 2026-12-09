import * as cheerio from 'cheerio';
import type { JobDatePosted, JobFilterOptions, JobRecord, MapJobContext, RemoteOkApiJob } from '../types.js';
import { extractJsonLd, findByType } from '../utils/jsonld.js';
import { buildApplyUrl, buildCompanyUrl, buildJobUrl, getBaseUrl } from '../utils/url.js';

const DAY_SECONDS = 86_400;

function clampSalary(value: unknown): number | null {
    const num = Number(value);
    if (!Number.isFinite(num) || num <= 0) return null;
    return num;
}

export function htmlToText(html: string | null | undefined): string | null {
    if (!html?.trim()) return null;
    const $ = cheerio.load(html);
    $('script, style').remove();
    const text = $.root().text().replace(/\s+/g, ' ').trim();
    return text || null;
}

export function formatSalary(min: number | null, max: number | null): string | null {
    if (min == null && max == null) return null;
    const fmt = (value: number) => `$${value.toLocaleString('en-US')}`;
    if (min != null && max != null) return `${fmt(min)} - ${fmt(max)}`;
    if (min != null) return `${fmt(min)}+`;
    return `Up to ${fmt(max!)}`;
}

function parseSalaryFromJsonLd(node: Record<string, unknown>): { min: number | null; max: number | null } {
    const base = node.baseSalary as Record<string, unknown> | undefined;
    const value = base?.value as Record<string, unknown> | undefined;
    return {
        min: clampSalary(value?.minValue),
        max: clampSalary(value?.maxValue),
    };
}

function resolveApplyUrl(raw: string | null | undefined, jobId: string): string {
    const fallback = buildApplyUrl(jobId);
    if (!raw?.trim()) return fallback;
    if (/\/remote-jobs\//i.test(raw)) return fallback;
    return raw;
}

function normalizeText(value: string | null | undefined): string {
    return (value ?? '').trim().toLowerCase();
}

function matchesKeyword(job: RemoteOkApiJob, keyword: string): boolean {
    const needle = normalizeText(keyword);
    if (!needle) return true;

    const haystacks = [
        job.position,
        job.company,
        job.location,
        job.description,
        ...(Array.isArray(job.tags) ? job.tags : []),
    ];

    return haystacks.some((part) => normalizeText(String(part ?? '')).includes(needle));
}

function matchesPartial(value: string | null | undefined, filter: string): boolean {
    const needle = normalizeText(filter);
    if (!needle) return true;
    return normalizeText(value).includes(needle);
}

function epochCutoff(datePosted: JobDatePosted): number | null {
    const now = Math.floor(Date.now() / 1000);
    switch (datePosted) {
        case 'day':
            return now - DAY_SECONDS;
        case 'week':
            return now - DAY_SECONDS * 7;
        case 'month':
            return now - DAY_SECONDS * 30;
        default:
            return null;
    }
}

export function passesJobFilters(job: RemoteOkApiJob, filters: JobFilterOptions): boolean {
    if (filters.keyword && !matchesKeyword(job, filters.keyword)) return false;
    if (filters.title && !matchesPartial(job.position, filters.title)) return false;
    if (filters.company && !matchesPartial(job.company, filters.company)) return false;
    if (filters.location && !matchesPartial(job.location, filters.location)) return false;

    const cutoff = epochCutoff(filters.datePosted ?? 'any');
    if (cutoff != null) {
        const epoch = Number(job.epoch ?? 0);
        if (!epoch || epoch < cutoff) return false;
    }

    return true;
}

export function mapApiJob(job: RemoteOkApiJob, ctx: MapJobContext): JobRecord | null {
    const jobId = String(job.id ?? '').trim();
    if (!jobId) return null;

    const salaryMin = clampSalary(job.salary_min);
    const salaryMax = clampSalary(job.salary_max);
    const descriptionHtml = job.description ?? null;

    const record: JobRecord = {
        featureType: ctx.featureType,
        jobId,
        slug: job.slug ?? null,
        title: job.position ?? null,
        company: job.company ?? null,
        companyUrl: buildCompanyUrl(job.company),
        companyLogo: job.company_logo || job.logo || null,
        location: job.location ?? null,
        tags: Array.isArray(job.tags) ? job.tags.map(String) : [],
        salary: formatSalary(salaryMin, salaryMax),
        salaryMin,
        salaryMax,
        employmentType: null,
        postedAt: job.date ?? null,
        descriptionHtml,
        descriptionText: htmlToText(descriptionHtml),
        applyUrl: resolveApplyUrl(job.apply_url, jobId),
        jobUrl: job.url ?? buildJobUrl(job.slug, jobId),
        searchQuery: ctx.searchQuery ?? null,
        searchTag: ctx.searchTag ?? null,
        sourceUrl: ctx.sourceUrl ?? null,
        position: ctx.position ?? null,
        scrapedAt: new Date().toISOString(),
    };

    if (ctx.includeRaw) {
        record.raw = { ...job };
    }

    return record;
}

export function mapJobPageHtml(html: string, jobId: string, ctx: MapJobContext): JobRecord | null {
    const $ = cheerio.load(html);
    const blocks = extractJsonLd($);
    const posting = findByType(blocks, 'JobPosting');

    const row = $(`tr.job[data-id="${jobId}"]`).first();
    const slug = row.attr('data-slug') ?? null;
    const company = row.attr('data-company') ?? null;
    const epoch = Number(row.attr('data-epoch') ?? 0) || null;

    let tags: string[] = [];
    const tagsScript = html.match(/var currentJobTags=(\[.*?\]);/);
    if (tagsScript?.[1]) {
        try {
            tags = JSON.parse(tagsScript[1]) as string[];
        } catch {
            tags = [];
        }
    }

    const descriptionHtml =
        $('.description[itemprop="description"]').first().html() ??
        posting?.description?.toString() ??
        null;

    const salaryFromLd = posting ? parseSalaryFromJsonLd(posting) : { min: null, max: null };

    const title =
        (posting?.title as string | undefined) ??
        ($('h2[itemprop="title"]').first().text().trim() || null);

    const companyName =
        (posting?.hiringOrganization as Record<string, unknown> | undefined)?.name?.toString() ??
        company ??
        ($('h3[itemprop="name"]').first().text().trim() || null);

    const postedAt = (posting?.datePosted as string | undefined) ?? null;
    const employmentType = (posting?.employmentType as string | undefined) ?? null;

    const record: JobRecord = {
        featureType: ctx.featureType,
        jobId,
        slug,
        title,
        company: companyName,
        companyUrl: buildCompanyUrl(companyName),
        companyLogo:
            (posting?.image as string | undefined) ??
            $('img.logo').first().attr('data-src') ??
            $('img.logo').first().attr('src') ??
            null,
        location:
            $('.location a').first().text().trim() ||
            extractLocationFromJsonLd(posting) ||
            null,
        tags,
        salary: formatSalary(salaryFromLd.min, salaryFromLd.max),
        salaryMin: salaryFromLd.min,
        salaryMax: salaryFromLd.max,
        employmentType,
        postedAt,
        descriptionHtml,
        descriptionText: htmlToText(descriptionHtml),
        applyUrl: buildApplyUrl(jobId),
        jobUrl: buildJobUrl(slug, jobId),
        searchQuery: ctx.searchQuery ?? null,
        searchTag: ctx.searchTag ?? null,
        sourceUrl: ctx.sourceUrl ?? `${getBaseUrl()}/remote-jobs/${slug ?? jobId}`,
        position: ctx.position ?? null,
        scrapedAt: new Date().toISOString(),
    };

    if (epoch && !record.postedAt) {
        record.postedAt = new Date(epoch * 1000).toISOString();
    }

    if (ctx.includeRaw) {
        record.raw = {
            jsonLd: posting ?? null,
            epoch,
            slug,
        };
    }

    return record.title || record.company || record.descriptionText ? record : null;
}

function extractLocationFromJsonLd(posting: Record<string, unknown> | null): string | null {
    if (!posting) return null;
    const locations = posting.jobLocation;
    const list = Array.isArray(locations) ? locations : locations ? [locations] : [];
    const labels = list
        .map((entry) => {
            const place = entry as Record<string, unknown>;
            const address = place.address as Record<string, unknown> | undefined;
            return [
                address?.addressLocality,
                address?.addressRegion,
                address?.addressCountry,
            ]
                .map((part) => String(part ?? '').trim())
                .filter(Boolean)
                .join(', ');
        })
        .filter(Boolean);
    return labels[0] ?? null;
}