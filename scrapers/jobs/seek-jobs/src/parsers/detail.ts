import type { JobRecord, SeekJobDetailResult } from '../types.js';
import { cleanText, stripHtml } from '../utils/fields.js';
import { absolutizeSeekUrl } from '../utils/url.js';

function parseDetailClassification(label: string | undefined): { classification: string | null; subClassification: string | null } {
    if (!label) return { classification: null, subClassification: null };
    const match = /^(.*?)\s*\((.+)\)$/.exec(label.trim());
    if (!match) return { classification: null, subClassification: cleanText(label) };
    return {
        subClassification: cleanText(match[1]),
        classification: cleanText(match[2]),
    };
}

function salaryLabel(salary: string | { label?: string } | null | undefined): string | null {
    if (!salary) return null;
    if (typeof salary === 'string') return cleanText(salary);
    if (typeof salary === 'object' && salary !== null && 'label' in salary) {
        return cleanText(String((salary as { label?: string }).label ?? null));
    }
    return null;
}

export function enrichJobFromDetail(record: JobRecord, detail: SeekJobDetailResult | null, includeRaw = false): JobRecord {
    if (!detail?.job) return record;

    const job = detail.job;
    const companyProfile = detail.companyProfile;
    const descriptionHtml = job.content2 ?? null;
    const descriptionText = stripHtml(descriptionHtml) ?? cleanText(job.abstract ?? null);
    const companyUrl = absolutizeSeekUrl(
        record.jobUrl.replace(/\/job\/\d+.*/, ''),
        companyProfile?.companyUrl ?? companyProfile?.relativeCompanyUrl ?? null,
    );

    return {
        ...record,
        title: cleanText(job.title ?? null) ?? record.title,
        company: cleanText(job.advertiser?.name ?? companyProfile?.name ?? null) ?? record.company,
        companyUrl: companyUrl ?? record.companyUrl,
        companyLogo:
            job.products?.branding?.logo?.url
            ?? companyProfile?.branding?.logo
            ?? record.companyLogo,
        location: cleanText(job.location?.label ?? null) ?? record.location,
        workplaceType: cleanText(detail.workArrangements?.label ?? null) ?? record.workplaceType,
        salary: salaryLabel(job.salary) ?? record.salary,
        snippet: cleanText(job.abstract ?? null) ?? record.snippet,
        listedAtISO: job.listedAt?.dateTimeUtc ?? record.listedAtISO,
        postedTimeAgo: cleanText(job.listedAt?.label ?? job.tracking?.postedTime ?? null) ?? record.postedTimeAgo,
        applyUrl: job.isLinkOut ? cleanText(job.shareLink ?? null) : record.applyUrl,
        descriptionText,
        descriptionHtml,
        classification: parseDetailClassification(job.classifications?.[0]?.label).classification ?? record.classification,
        subClassification: parseDetailClassification(job.classifications?.[0]?.label).subClassification ?? record.subClassification,
        bulletPoints: job.products?.bullets?.length ? job.products.bullets : record.bulletPoints,
        advertiserId: job.advertiser?.id ?? record.advertiserId,
        raw: includeRaw ? { ...record.raw, detail } : record.raw,
    };
}