
import { cleanText, stripHtml } from '../utils/fields.js';

export interface IndeedJobDetailModel {
    jobInfoHeaderModel?: {
        jobTitle?: string;
        companyName?: string;
        formattedLocation?: string;
        companyOverviewLink?: string;
        remoteWorkModel?: { type?: string };
        subtitle?: string;
        companyReviewModel?: {
            ratingsModel?: { rating?: number; count?: number };
        };
    };
    sanitizedJobDescription?:
        | string
        | {
              content?: string;
              contentKind?: string;
          };
    jobMetadataHeaderModel?: {
        jobType?: string;
        jobLocation?: string;
    };
    benefitsModel?: {
        benefits?: Array<{ label?: string }>;
    };
    hiringInsightsModel?: {
        age?: string;
        numOfCandidates?: number | null;
    };
    indeedApplyButtonContainer?: {
        disabled?: boolean;
    };
    [key: string]: unknown;
}

function parseJsonObjectAt(html: string, start: number): Record<string, unknown> | null {
    let depth = 0;
    let inString = false;
    let escaped = false;

    for (let i = start; i < html.length; i += 1) {
        const ch = html[i];
        if (inString) {
            if (escaped) escaped = false;
            else if (ch === '\\') escaped = true;
            else if (ch === '"') inString = false;
            continue;
        }

        if (ch === '"') {
            inString = true;
            continue;
        }
        if (ch === '{') depth += 1;
        if (ch === '}') {
            depth -= 1;
            if (depth === 0) {
                try {
                    return JSON.parse(html.slice(start, i + 1)) as Record<string, unknown>;
                } catch {
                    return null;
                }
            }
        }
    }

    return null;
}

function resolveDescriptionHtml(model: IndeedJobDetailModel): string | null {
    const sjd = model.sanitizedJobDescription;
    if (typeof sjd === 'string') {
        const trimmed = sjd.trim();
        return trimmed || null;
    }
    const content = sjd?.content?.trim();
    return content || null;
}

export function extractInitialData(html: string): Record<string, unknown> | null {
    const marker = 'window._initialData';
    const markerIndex = html.indexOf(marker);
    if (markerIndex < 0) return null;

    const braceStart = html.indexOf('{', markerIndex);
    if (braceStart < 0) return null;

    return parseJsonObjectAt(html, braceStart);
}

export function parseEmbeddedJobDetail(html: string): {
    model: IndeedJobDetailModel | null;
    descriptionHtml: string | null;
    descriptionText: string | null;
} {
    const initial = extractInitialData(html);
    if (!initial) {
        return { model: null, descriptionHtml: null, descriptionText: null };
    }

    const wrapper = initial['jobInfoWrapperModel'] as Record<string, unknown> | undefined;
    const model = (wrapper?.['jobInfoModel'] ?? initial['jobInfoModel']) as IndeedJobDetailModel | undefined;
    if (!model) {
        return { model: null, descriptionHtml: null, descriptionText: null };
    }

    const rawHtml = resolveDescriptionHtml(model);
    const descriptionHtml = rawHtml && !rawHtml.startsWith('.css') ? rawHtml : null;
    const descriptionText = descriptionHtml ? stripHtml(descriptionHtml) : null;

    return { model, descriptionHtml, descriptionText };
}

export function detailBenefits(model: IndeedJobDetailModel | null): string[] {
    if (!model?.benefitsModel?.benefits) return [];
    return model.benefitsModel.benefits
        .map((b) => cleanText(b.label ?? null))
        .filter((b): b is string => Boolean(b));
}

export function mergeDetailIntoMosaic(
    detail: ReturnType<typeof parseEmbeddedJobDetail>,
): Partial<{
    title: string | null;
    company: string | null;
    location: string | null;
    descriptionText: string | null;
    descriptionHtml: string | null;
    benefits: string[];
    salary: string | null;
    applicantCount: number | null;
    indeedApply: boolean | null;
}> {
    const header = detail.model?.jobInfoHeaderModel;
    const out: ReturnType<typeof mergeDetailIntoMosaic> = {};

    if (header?.jobTitle) out.title = cleanText(header.jobTitle);
    if (header?.companyName) out.company = cleanText(header.companyName);
    if (header?.formattedLocation) out.location = cleanText(header.formattedLocation);

    if (detail.descriptionText) out.descriptionText = detail.descriptionText;
    if (detail.descriptionHtml) out.descriptionHtml = detail.descriptionHtml;

    const benefits = detailBenefits(detail.model);
    if (benefits.length) out.benefits = benefits;

    const insights = detail.model?.hiringInsightsModel;
    if (insights?.numOfCandidates != null) out.applicantCount = insights.numOfCandidates;

    if (detail.model?.indeedApplyButtonContainer) {
        out.indeedApply = !detail.model.indeedApplyButtonContainer.disabled;
    }

    return out;
}