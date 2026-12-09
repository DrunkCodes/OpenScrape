/**
 * Pure mapping helpers: live-feed rows → flat dataset records.
 * No I/O here — easy to unit-test, no side effects.
 */

import { load } from 'cheerio';
import type { FeatureType, JobRecord } from '../types.js';
import { emptyJobRecord } from '../types.js';
import type { FeedJob } from './workingNomadsClient.js';

/** Extract the numeric job id from a job link (`/job/go/<id>/`). */
export function extractJobId(jobUrl: string): string | null {
    const match = jobUrl.match(/\/job\/(?:go\/)?(\d+)\/?/i) ?? jobUrl.match(/(\d{4,})/);
    return match?.[1] ?? null;
}

/** Split the feed's comma-separated tags into a clean list. */
export function splitTags(tags: unknown): string[] {
    if (Array.isArray(tags)) return tags.map(String).map((t) => t.trim()).filter(Boolean);
    if (typeof tags !== 'string' || !tags.trim()) return [];
    return tags
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
}

/** Strip markup from a feed description into plain readable text. */
export function descriptionToText(html: unknown): string | null {
    if (typeof html !== 'string' || !html.trim()) return null;
    try {
        const $ = load(html);
        $('script, style').remove();
        const text = $.root().text().replace(/\s+/g, ' ').trim();
        if (!text) return null;
        return text.length > 20_000 ? `${text.slice(0, 20_000)}…` : text;
    } catch {
        const text = html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
        return text || null;
    }
}

/** Normalize the feed's publish timestamp to ISO (null when unparseable). */
export function normalizePostedAt(pubDate: unknown): string | null {
    if (typeof pubDate !== 'string' || !pubDate.trim()) return null;
    const time = Date.parse(pubDate);
    if (Number.isNaN(time)) return null;
    return new Date(time).toISOString();
}

/** Map one live-feed row to a flat job record. */
export function feedJobToRecord(
    row: FeedJob,
    searchQuery: string | null,
    featureType: FeatureType = 'job_search',
): JobRecord {
    const record = emptyJobRecord();
    record.featureType = featureType;
    record.jobId = extractJobId(row.url ?? '');
    record.title = row.title?.trim() || null;
    record.companyName = row.company_name?.trim() || null;
    record.category = row.category_name?.trim() || null;
    record.tags = splitTags(row.tags);
    record.location = row.location?.trim() || null;
    // The board lists remote openings only.
    record.remote = true;
    record.jobUrl = row.url?.trim() || null;
    record.applyUrl = null;
    record.description = descriptionToText(row.description);
    record.postedAt = normalizePostedAt(row.pub_date);
    record.detailsFetched = false;
    record.searchQuery = searchQuery || null;
    record.source = 'live_feed';
    record.scrapedAt = new Date().toISOString();
    return record;
}

/** True when a record matches a keyword (title, company, description, tags, category). */
export function matchesKeyword(record: JobRecord, keyword: string): boolean {
    const needle = keyword.trim().toLowerCase();
    if (!needle) return true;
    const haystack = [record.title, record.companyName, record.description, record.category, record.location]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
    if (haystack.includes(needle)) return true;
    return record.tags.some((tag) => tag.toLowerCase().includes(needle));
}

/** True when a record matches a category filter (exact, case-insensitive). */
export function matchesCategory(record: JobRecord, category: string): boolean {
    const want = category.trim().toLowerCase();
    if (!want) return true;
    return (record.category ?? '').toLowerCase() === want;
}

/** True when a record matches a location filter (substring, case-insensitive). */
export function matchesLocation(record: JobRecord, location: string): boolean {
    const want = location.trim().toLowerCase();
    if (!want) return true;
    return (record.location ?? '').toLowerCase().includes(want);
}
