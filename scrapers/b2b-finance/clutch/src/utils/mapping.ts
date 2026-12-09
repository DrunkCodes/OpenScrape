/**
 * Row-shaping helpers shared by every feature.
 *
 * Everything here is about presentation and identity of a row — nothing in this
 * module decides whether a row is exported.
 */

import type { CompanyRecord, NormalizedSearchTask, ReviewRecord } from '../types.js';

export function nowIso(): string {
    return new Date().toISOString();
}

/** Human-readable label for one directory lookup. */
export function taskLabel(task: NormalizedSearchTask): string {
    return [task.service, task.location].filter(Boolean).join(' | ');
}

/**
 * Stable identity for a company row. The published company id is preferred so
 * the same company reached through two lookups is exported once.
 */
export function dedupeKeyOf(record: CompanyRecord): string {
    return record.profileId || record.profileUrl;
}

/** Location string built from the parts a company publishes. */
export function joinLocation(parts: (string | undefined)[]): string | undefined {
    const clean = parts.map((part) => (part || '').trim()).filter(Boolean);
    return clean.length ? clean.join(', ') : undefined;
}

/**
 * Order reviews newest-first and cap them.
 *
 * The pages arrive newest-first already, so this is a stable trim — but the
 * sort keeps the cap honest when a row was topped up from a second page.
 */
export function capReviews(reviews: ReviewRecord[], limit: number): ReviewRecord[] {
    const scored = reviews.map((review, index) => ({ review, index, time: dateValue(review.date) }));
    scored.sort((a, b) => {
        if (a.time !== b.time) return b.time - a.time;
        return a.index - b.index;
    });
    return scored.slice(0, Math.max(0, limit)).map((entry) => entry.review);
}

/** Milliseconds for a published review date, or 0 when it cannot be read. */
function dateValue(raw: string | undefined): number {
    if (!raw) return 0;
    const parsed = Date.parse(raw);
    return Number.isFinite(parsed) ? parsed : 0;
}

/** Drop empty strings, empty arrays, and null-ish fields from a finished row. */
export function finaliseRecord(record: CompanyRecord): CompanyRecord {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(record as unknown as Record<string, unknown>)) {
        if (value === undefined || value === null) continue;
        if (typeof value === 'string' && value.trim() === '') continue;
        if (Array.isArray(value) && value.length === 0) continue;
        if (typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0) continue;
        out[key] = value;
    }
    return out as unknown as CompanyRecord;
}
