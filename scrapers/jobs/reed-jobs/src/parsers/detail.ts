import type { JobRecord, ReedJobDetails } from '../types.js';
import { buildCompanyUrl, buildLogoUrl } from '../utils/url.js';
import { extractPageProps } from './nextData.js';

interface DetailPageProps {
    consolidatedJobDetails?: {
        jobDetails?: ReedJobDetails;
    };
}

export function parseJobDetailPage(html: string): ReedJobDetails | null {
    const pageProps = extractPageProps<DetailPageProps>(html);
    return pageProps?.consolidatedJobDetails?.jobDetails ?? null;
}

export function enrichJobRecord(record: JobRecord, detail: ReedJobDetails, includeRaw: boolean): JobRecord {
    const location = detail.jobLocation;
    const salary = detail.jobSalary;
    const owner = detail.jobOwner;

    const enriched: JobRecord = {
        ...record,
        title: detail.title ?? record.title,
        company: owner?.profileName ?? owner?.ouName ?? record.company,
        companyId: owner?.profileId ?? record.companyId,
        companyUrl: buildCompanyUrl(owner?.profileUrl ?? owner?.companyProfileUrl ?? null) ?? record.companyUrl,
        companyLogo: buildLogoUrl(owner?.profileLogoImage ?? null) ?? record.companyLogo,
        location: location?.locationName ?? record.location,
        county: location?.countyName ?? record.county,
        region: location?.regionName ?? record.region,
        country: location?.countryName ?? record.country,
        remoteWorkingOption: location?.workingOption ?? location?.inferredJobLocationType ?? record.remoteWorkingOption,
        isRemote: location?.isRemoteJob ?? record.isRemote,
        salary: salary?.displaySalary ?? record.salary,
        salaryMin: salary?.from ?? record.salaryMin,
        salaryMax: salary?.to ?? record.salaryMax,
        salaryPeriod: salary?.type?.name ?? record.salaryPeriod,
        employmentType: buildEmploymentType(detail),
        contractType: detail.jobContractType?.name ?? record.contractType,
        isFullTime: detail.jobEmploymentHours?.isFullTime ?? record.isFullTime,
        isPartTime: detail.jobEmploymentHours?.isPartTime ?? record.isPartTime,
        isGraduate: detail.isGraduate ?? record.isGraduate,
        isEasyApply: detail.isEasyApply ?? record.isEasyApply,
        isAgency: detail.isAgency ?? record.isAgency,
        isDirectEmployer: detail.isEmployer ?? record.isDirectEmployer,
        sector: detail.jobSector?.name ?? record.sector,
        parentSector: detail.jobSector?.parentName ?? record.parentSector,
        taxonomy: detail.taxonomy ?? record.taxonomy,
        postedAt: detail.displayDate ?? detail.createdDate ?? record.postedAt,
        updatedAt: detail.updatedDate ?? record.updatedAt,
        expiresAt: detail.expiryDate ?? record.expiresAt,
        descriptionHtml: detail.description ?? record.descriptionHtml,
        descriptionText: htmlToText(detail.description) ?? record.descriptionText,
        applyUrl: record.applyUrl,
    };

    if (includeRaw) {
        enriched.raw = {
            ...(record.raw ?? {}),
            detail,
        };
    }

    return enriched;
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
    return html
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&#x27;/gi, "'")
        .replace(/\s+/g, ' ')
        .trim() || null;
}