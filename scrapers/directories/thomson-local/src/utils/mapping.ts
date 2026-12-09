/**
 * Row builders and in-place enrichment helpers. Enrichment only ADDS fields —
 * it never filters a discovered business out.
 */
import type { BusinessRecord } from '../types.js';
import { listingKey } from './slugs.js';

/** Base row for a manually supplied listing address. */
export function buildBaseRecord(profileUrl: string, featureType: 'search' | 'scrape_by_url'): BusinessRecord {
    return {
        type: 'business',
        featureType,
        platform: 'thomsonlocal',
        name: '',
        profileUrl,
        businessId: undefined,
        scrapedAt: new Date().toISOString(),
    };
}

/** Stable dedupe key for a row. */
export function dedupeKeyFor(record: BusinessRecord): string {
    return record.businessId || listingKey(record.profileUrl);
}

/** Merge lead-detail fields (website, phones, emails, socials) in place. */
export function applyContactDiscovery(
    record: BusinessRecord,
    found: { website?: string; websiteDomain?: string; emails: string[]; phones: string[]; socials?: Record<string, string> },
    phoneHint?: string,
): BusinessRecord {
    const out = { ...record };
    if (found.website && !out.website) {
        out.website = found.website;
        out.websiteDomain = found.websiteDomain;
    }
    const phones = new Set(out.phones ?? []);
    if (out.phone) phones.add(out.phone);
    if (phoneHint) phones.add(phoneHint);
    for (const p of found.emails.length ? [] : []) phones.add(p);
    for (const p of found.phones) phones.add(p);
    if (phones.size) out.phones = [...phones];
    if (found.emails.length) {
        const emails = new Set([...(out.emails ?? []), ...found.emails]);
        out.emails = [...emails];
        out.email = out.email ?? found.emails[0];
        out.emailDiscovery = true;
    }
    if (found.socials && Object.keys(found.socials).length) {
        out.socials = { ...(out.socials ?? {}), ...found.socials };
    }
    out.contactDiscovery = true;
    return out;
}
