import * as cheerio from 'cheerio';
import type { FeatureType, JobRecord, MosaicJobResult } from '../types.js';
import { cleanText, nowISO, toISO } from '../utils/fields.js';
import { extractJsonLd, findByType } from '../utils/jsonld.js';
import { absolutizeIndeedUrl, buildJobUrl } from '../utils/url.js';
import { mergeDetailIntoMosaic, parseEmbeddedJobDetail } from './detail.js';
import { extractTaxonomyLabels, mosaicRemoteType, mosaicSalary, mosaicSnippet } from './search.js';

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

function remoteLabel(type: string | null | undefined): string | null {
    if (!type) return null;
    const map: Record<string, string> = {
        REMOTE_ALWAYS: 'Remote',
        REMOTE_HYBRID: 'Hybrid',
        REMOTE_DISABLED: 'On-site',
    };
    return map[type] ?? type.replace(/_/g, ' ').toLowerCase();
}

function taxonomyValue(result: MosaicJobResult, groupLabel: string): string | null {
    for (const group of result.taxonomyAttributes ?? []) {
        if ((group.label ?? '').toLowerCase().includes(groupLabel.toLowerCase())) {
            const labels = (group.attributes ?? []).map((a) => a.label).filter(Boolean);
            if (labels.length) return labels.join(', ');
        }
    }
    return null;
}

export function jobFromMosaicResult(result: MosaicJobResult, ctx: JobCardContext): JobRecord | null {
    const jobKey = result.jobkey;
    if (!jobKey) return null;

    const title = cleanText(result.displayTitle ?? result.title ?? null);
    const company = cleanText(result.company ?? null);
    const companyUrl = absolutizeIndeedUrl(ctx.baseUrl, result.companyOverviewLink ?? null);
    const jobUrl = buildJobUrl(ctx.baseUrl, jobKey);
    const jobTypes = Array.isArray(result.jobTypes) ? result.jobTypes.map(String) : [];
    const requirements = extractTaxonomyLabels(result);

    return {
        featureType: ctx.featureType,
        jobKey,
        title,
        company,
        companyUrl,
        companyLogo: result.companyBrandingAttributes?.logoUrl ?? null,
        companyRating: typeof result.companyRating === 'number' ? result.companyRating : null,
        companyReviewCount: typeof result.companyReviewCount === 'number' ? result.companyReviewCount : null,
        location: cleanText(result.formattedLocation ?? null),
        workplaceType: mosaicRemoteType(result),
        salary: mosaicSalary(result),
        jobTypes,
        snippet: mosaicSnippet(result),
        listedAtISO: toISO(result.pubDate),
        postedTimeAgo: cleanText(result.formattedRelativeTime ?? null),
        applyUrl: null,
        jobUrl,
        descriptionText: null,
        descriptionHtml: null,
        seniorityLevel: taxonomyValue(result, 'experience') ?? taxonomyValue(result, 'experience level'),
        employmentType: jobTypes[0] ?? taxonomyValue(result, 'job-types'),
        jobFunction: taxonomyValue(result, 'category') ?? taxonomyValue(result, 'job function'),
        industries: null,
        benefits: [],
        requirements,
        applicantCount: null,
        indeedApply: result.indeedApplyEnabled ?? null,
        sponsored: result.sponsored ?? null,
        newJob: result.newJob ?? null,
        searchQuery: ctx.searchQuery ?? null,
        searchLocation: ctx.searchLocation ?? null,
        searchCompany: ctx.searchCompany ?? null,
        position: ctx.position ?? null,
        sourceUrl: ctx.sourceUrl ?? jobUrl,
        scrapedAt: nowISO(),
        raw: ctx.includeRaw ? { mosaic: result } : undefined,
    };
}

export function enrichJobFromDetailHtml(
    record: JobRecord,
    html: string,
    includeRaw = false,
): JobRecord {
    const embedded = parseEmbeddedJobDetail(html);
    if (embedded.model || embedded.descriptionText) {
        const merged = mergeDetailIntoMosaic(embedded);
        return {
            ...record,
            title: merged.title ?? record.title,
            company: merged.company ?? record.company,
            location: merged.location ?? record.location,
            descriptionText: merged.descriptionText ?? record.descriptionText,
            descriptionHtml: merged.descriptionHtml ?? record.descriptionHtml,
            benefits: merged.benefits?.length ? merged.benefits : record.benefits,
            applicantCount: merged.applicantCount ?? record.applicantCount,
            indeedApply: merged.indeedApply ?? record.indeedApply,
            workplaceType: record.workplaceType
                ?? remoteLabel(embedded.model?.jobInfoHeaderModel?.remoteWorkModel?.type),
            raw: includeRaw
                ? { ...record.raw, detailModel: embedded.model ?? undefined }
                : record.raw,
        };
    }

    const $ = cheerio.load(html);
    const descEl = $('#jobDescriptionText').first();
    if (!descEl.length) {
        const ld = findByType(extractJsonLd($), 'JobPosting');
        const ldDesc = ld?.description ? cleanText(String(ld.description)) : null;
        if (ldDesc) {
            return {
                ...record,
                descriptionText: ldDesc,
                salary: record.salary ?? extractSalary(ld),
            };
        }
        return record;
    }

    const descriptionHtml = descEl.html();
    const descriptionText = cleanText(descEl.text());
    const ld = findByType(extractJsonLd($), 'JobPosting');

    return {
        ...record,
        descriptionHtml: descriptionHtml ?? record.descriptionHtml,
        descriptionText: descriptionText ?? record.descriptionText,
        salary: record.salary ?? extractSalary(ld),
        raw: includeRaw ? { ...record.raw, jsonLd: ld ?? undefined } : record.raw,
    };
}

function extractSalary(ld: Record<string, unknown> | null): string | null {
    if (!ld) return null;
    const bs = ld['baseSalary'] as Record<string, unknown> | undefined;
    if (!bs) return null;
    const value = bs['value'] as Record<string, unknown> | undefined;
    const currency = bs['currency'] ?? '';
    if (value) {
        const min = value['minValue'];
        const max = value['maxValue'];
        const unit = value['unitText'];
        if (min || max) return cleanText(`${currency} ${min ?? ''}${max ? `-${max}` : ''} ${unit ?? ''}`);
    }
    return null;
}

export function jobFromDetailHtml(
    html: string,
    jobKey: string,
    ctx: Omit<JobCardContext, 'position'> & { position?: number | null },
): JobRecord {
    const stub: MosaicJobResult = { jobkey: jobKey };
    const base = jobFromMosaicResult(stub, { ...ctx, position: ctx.position ?? null })!;
    return enrichJobFromDetailHtml(base, html, ctx.includeRaw);
}