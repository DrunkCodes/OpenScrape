/**
 * Shared record-mapping helpers: board/company payloads → stable flat rows.
 * Used by every feature so job and company shapes stay identical everywhere.
 */

import type { CompanyRecord, FeatureType, JobRecord } from '../types.js';
import { emptyCompanyRecord, emptyJobRecord } from '../types.js';
import {
    companyUrlForSlug,
    htmlToText,
    jobUrlForId,
    type CompanyPayload,
    type ListingJob,
} from './workAtAStartupClient.js';

export function nowIso(): string {
    return new Date().toISOString();
}

/** Trimmed string or null. */
export function s(v: unknown): string | null {
    return typeof v === 'string' && v.trim() ? v.trim() : null;
}

/**
 * Board-text keyword match: a keyword matches when every one of its
 * space-separated tokens appears in the card text (title, role, tagline,
 * job type, company). A row matches when any keyword matches; an empty
 * keyword list matches everything (browse mode).
 */
export function matchesKeywords(row: ListingJob, keywords: string[]): boolean {
    const terms = keywords.map((k) => k.trim().toLowerCase()).filter(Boolean);
    if (!terms.length) return true;
    const haystack = [row.title, row.roleType, row.companyOneLiner, row.jobType, row.companyName]
        .filter(Boolean)
        .join(' \n ')
        .toLowerCase();
    return terms.some((term) => term.split(/\s+/).every((token) => token && haystack.includes(token)));
}

export function isRemoteLocation(location: string | null): boolean | null {
    if (!location) return null;
    return /remote/i.test(location);
}

export function workplaceTypeOf(location: string | null): string | null {
    if (!location) return null;
    const lower = location.toLowerCase();
    const remote = /remote/.test(lower);
    const onsite = /san francisco|new york|hq|hub|onsite|hybrid/.test(lower);
    if (remote && onsite) return 'Hybrid';
    if (remote) return 'Remote';
    if (onsite) return 'On-site';
    return null;
}

/** Fast job card from one board listing. */
export function listingToJobRecord(
    row: ListingJob,
    searchQuery: string | null,
    featureType: FeatureType,
): JobRecord {
    const record = emptyJobRecord();
    record.featureType = featureType;
    const id = String(row.id);
    record.jobId = id;
    record.title = row.title ?? null;
    record.companyName = row.companyName ?? null;
    record.companySlug = row.companySlug ?? null;
    record.companyBatch = row.companyBatch ?? null;
    record.companyTagline = row.companyOneLiner ?? null;
    record.companyProfileUrl = row.companySlug ? companyUrlForSlug(row.companySlug) : null;
    record.jobUrl = jobUrlForId(id);
    record.location = row.location ?? null;
    record.workplaceType = workplaceTypeOf(row.location ?? null);
    record.remote = isRemoteLocation(row.location ?? null);
    record.jobType = row.jobType ?? null;
    record.roleType = row.roleType ?? null;
    record.salary = row.salary ?? null;
    record.salaryRange = row.salary ?? null;
    record.postedAt = row.companyLastActiveAt ?? null;
    record.searchQuery = searchQuery;
    record.scrapedAt = nowIso();
    return record;
}

export interface CompanyMappingOptions {
    featureType: FeatureType;
    searchQuery?: string | null;
    source?: string;
    withLeadDetails?: boolean;
}

/** Full company row from a company profile payload. */
export function companyToRecord(company: CompanyPayload, opts: CompanyMappingOptions): CompanyRecord {
    const slug = company.slug ?? '';
    const record = emptyCompanyRecord();
    record.featureType = opts.featureType;
    record.companyId = company.slug ?? null;
    record.name = company.name ?? null;
    record.slug = company.slug ?? null;
    record.profileUrl = slug ? companyUrlForSlug(slug) : null;
    record.description =
        [company.description, htmlToText(company.hiringDescriptionHtml)].filter(Boolean).join('\n\n') || null;
    record.tagline = company.description ?? null;
    record.location = company.location ?? null;
    record.batch = company.batch ?? null;
    record.industry = company.industry ?? null;
    record.industries = company.industries ?? [];
    record.teamSize = typeof company.teamSize === 'number' ? company.teamSize : null;
    record.companySize = typeof company.teamSize === 'number' ? company.teamSize : null;
    record.logoUrl = company.logoUrl ?? null;
    record.website = company.url ?? null;
    record.twitterUrl = company.twitterUrl ?? null;
    record.facebookUrl = company.facebookUrl ?? null;
    record.founders = (company.founders ?? []).map((f) => ({
        name: f.name ?? null,
        linkedinUrl: f.linkedin ?? null,
        bio: f.bio ?? null,
    }));
    record.openJobs = (company.jobs ?? []).map((j) => ({
        jobId: String(j.id),
        title: j.title ?? null,
        location: j.location ?? null,
        jobType: j.jobType ?? null,
        salaryRange: j.salaryRange ?? null,
        jobUrl: jobUrlForId(j.id),
    }));
    record.openJobsCount = record.openJobs.length;
    record.detailsFetched = true;
    record.searchQuery = opts.searchQuery ?? null;
    record.source = opts.source ?? 'company_directory';
    if (opts.withLeadDetails !== false) {
        record.leadDetails = {
            website: company.url ?? null,
            twitterUrl: company.twitterUrl ?? null,
            facebookUrl: company.facebookUrl ?? null,
            linkedinUrl: null,
            email: null,
            emails: [],
            phone: null,
            phones: [],
            address: company.location ?? null,
        };
    }
    record.scrapedAt = nowIso();
    return record;
}
