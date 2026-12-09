/**
 * Shared record-mapping primitives: timestamping, text truncation, and the
 * add-only merge that enrichment uses to fill a row in place.
 *
 * Nothing here drops data — a patch only overwrites a field when it carries a
 * non-empty value, so partial rows are never filtered or lost.
 */

import type { BusinessRecord } from '../types.js';

export function nowIso(): string {
    return new Date().toISOString();
}

/** Cap free-text fields so one pathological page cannot bloat a row. */
export function truncate(text: string | undefined, maxChars: number): string | undefined {
    const value = String(text || '').trim();
    if (!value) return undefined;
    return value.length > maxChars ? value.slice(0, maxChars) : value;
}

/**
 * Guarantee every dataset-schema field exists on the row before it is pushed.
 *
 * Columns in the dataset view are built from the keys actually present on
 * rows: a field that is merely "missing" (rather than explicitly empty)
 * never gets a column and looks like the Actor cannot produce it. So every
 * row carries the full shape — unknown text/numbers as `null`, unknown lists
 * as `[]` — whether or not any enrichment ran for it.
 */
export function finalizeRecord(rec: BusinessRecord): BusinessRecord {
    const out = { ...rec } as BusinessRecord & Record<string, unknown>;

    const nullable: string[] = [
        'category',
        'description',
        'phone',
        'mobile',
        'fax',
        'email',
        'website',
        'instagram',
        'facebook',
        'linkedin',
        'twitter',
        'street',
        'city',
        'state',
        'zipCode',
        'country',
        'location',
        'lat',
        'lng',
        'rating',
        'reviewCount',
        'logoUrl',
        'claimed',
        'ownerVerified',
        'yearEstablished',
        'employees',
        'searchKeyword',
        'searchLocation',
        'searchTaskIndex',
        'searchTaskLabel',
        'profileId',
        'source',
    ];
    for (const key of nullable) {
        if (out[key] == null || out[key] === '') out[key] = null;
    }

    const lists: string[] = ['categories', 'emails', 'socials', 'reviews', 'amenities'];
    for (const key of lists) {
        if (!Array.isArray(out[key])) out[key] = [];
    }

    if (out.detailsFetched == null) out.detailsFetched = false;
    if (out.leadDetails == null) out.leadDetails = false;

    out.scrapedAt = typeof out.scrapedAt === 'string' && out.scrapedAt ? out.scrapedAt : nowIso();
    return out as BusinessRecord;
}
