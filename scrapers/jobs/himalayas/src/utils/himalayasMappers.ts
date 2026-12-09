/**
 * Map live Himalayas feed objects to flat, stable dataset rows.
 *
 * Cards already carry the full posting, so enrichment only parses the
 * stored description into text — no second collection pass is needed.
 */

import { load } from 'cheerio';
import { cleanNumber, cleanText, normalizeEmploymentType, toIsoDate } from './mapping.js';
import type { FeatureType, JobRecord } from '../types.js';
import type { HimalayasApiJob } from './himalayasClient.js';

export interface MapContext {
    featureType: FeatureType;
    source: string;
    searchQuery?: string | null;
    searchCountry?: string | null;
    position?: number | null;
}

/** Strip posting HTML to readable plain text. */
export function htmlToText(html: unknown): string | null {
    if (typeof html !== 'string' || !html.trim()) return null;
    try {
        const $ = load(html);
        $('script, style, noscript').remove();
        const text = $.text().replace(/\s+/g, ' ').trim();
        return text || null;
    } catch {
        return cleanText(html);
    }
}

/** Human salary label from structured pay fields, e.g. "$140k–$175k USD / year". */
export function formatSalary(job: HimalayasApiJob): string | null {
    const min = cleanNumber(job.minSalary);
    const max = cleanNumber(job.maxSalary);
    if (min === null && max === null) return null;
    const fmt = (n: number): string =>
        n >= 1000 && Number.isInteger(n / 1000) ? `$${Math.round(n / 1000)}k` : `$${n.toLocaleString('en-US')}`;
    const range = min !== null && max !== null ? `${fmt(min)}–${fmt(max)}` : fmt((min ?? max) as number);
    const currency = cleanText(job.currency);
    const period = cleanText(job.salaryPeriod)?.toLowerCase();
    return `${range}${currency && currency.toUpperCase() !== 'USD' ? ` ${currency.toUpperCase()}` : ''}${period ? ` / ${period}` : ''}`;
}

/** Short location label from location restrictions. */
export function formatLocation(job: HimalayasApiJob): string | null {
    const restrictions = Array.isArray(job.locationRestrictions)
        ? job.locationRestrictions.map((l) => String(l ?? '').trim()).filter(Boolean)
        : [];
    if (!restrictions.length) return 'Remote';
    if (restrictions.length === 1) return restrictions[0];
    if (restrictions.length <= 3) return restrictions.join(', ');
    return `Remote (${restrictions.length} regions)`;
}

/** ISO timestamp from a Unix epoch (seconds or milliseconds) or date string. */
export function epochToIso(value: unknown): string | null {
    if (value === null || value === undefined || value === '') return null;
    if (typeof value === 'number' || /^\d+(\.\d+)?$/.test(String(value).trim())) {
        const num = Number(value);
        if (!Number.isFinite(num)) return null;
        const ms = num < 1_000_000_000_000 ? num * 1000 : num;
        const d = new Date(ms);
        return Number.isNaN(d.getTime()) ? null : d.toISOString();
    }
    return toIsoDate(value);
}

/** Stable job id from the canonical link: "company-slug/job-slug". */
export function jobIdFromGuid(job: HimalayasApiJob): string | null {
    const guid = cleanText(job.guid);
    if (!guid) return null;
    const match = guid.match(/\/companies\/([^/?#]+)\/jobs\/([^/?#]+)/i);
    if (match) return `${match[1].toLowerCase()}/${match[2].toLowerCase()}`;
    return guid;
}

/** Map one feed object to a dataset row (fast card; details off). */
export function mapApiJobToRecord(job: HimalayasApiJob, ctx: MapContext): JobRecord {
    const guid = cleanText(job.guid);
    const company = cleanText(job.companyName);
    const seniority = Array.isArray(job.seniority)
        ? job.seniority.map((s) => String(s ?? '').trim()).filter(Boolean)
        : [];
    const categories = Array.isArray(job.categories)
        ? [...new Set(job.categories.map((c) => String(c ?? '').trim()).filter(Boolean))]
        : [];
    const locationRestrictions = Array.isArray(job.locationRestrictions)
        ? job.locationRestrictions.map((l) => String(l ?? '').trim()).filter(Boolean)
        : [];
    const timezoneRestrictions = Array.isArray(job.timezoneRestrictions)
        ? job.timezoneRestrictions.filter((t) => t !== null && t !== undefined && String(t).trim() !== '')
        : [];

    return {
        featureType: ctx.featureType,
        jobId: jobIdFromGuid(job),
        title: cleanText(job.title),
        company,
        companySlug: cleanText(job.companySlug)?.toLowerCase() ?? null,
        companyLogo: cleanText(job.companyLogo),
        location: formatLocation(job),
        locationRestrictions,
        timezoneRestrictions,
        salary: formatSalary(job),
        salaryMin: cleanNumber(job.minSalary),
        salaryMax: cleanNumber(job.maxSalary),
        salaryCurrency: cleanText(job.currency)?.toUpperCase() ?? null,
        salaryPeriod: cleanText(job.salaryPeriod)?.toLowerCase() ?? null,
        snippet: cleanText(job.excerpt),
        categories,
        seniority: seniority.length ? seniority.join(', ') : null,
        postedAt: epochToIso(job.pubDate),
        expiryDate: epochToIso(job.expiryDate),
        employmentType: normalizeEmploymentType(job.employmentType),
        descriptionText: null,
        detailsFetched: false,
        jobUrl: guid ?? '',
        applicationLink: cleanText(job.applicationLink),
        searchQuery: ctx.searchQuery ?? null,
        searchCountry: ctx.searchCountry ?? null,
        position: ctx.position ?? null,
        source: ctx.source,
        scrapedAt: new Date().toISOString(),
    };
}

/** Enrich a row in place with its full description text (adds, never drops). */
export function enrichRecordWithDetails(record: JobRecord, job: HimalayasApiJob): void {
    const text = htmlToText(job.description);
    if (text) record.descriptionText = text;
    if (!record.postedAt) record.postedAt = epochToIso(job.pubDate);
    if (!record.expiryDate) record.expiryDate = epochToIso(job.expiryDate);
    record.detailsFetched = true;
}
