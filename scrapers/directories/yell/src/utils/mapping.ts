/**
 * Record construction helpers. Keeps the published row shape in one place so
 * every feature emits identical fields.
 */
import type { BusinessRecord } from '../types.js';
import { extractBusinessId, listingPath, profileUrl } from './slugs.js';
import type { WebsiteDiscoveryResult } from './websiteDiscovery.js';

export interface RecordMeta {
    keyword?: string;
    location?: string;
    taskIndex?: number;
    taskLabel?: string;
}

/** Skeleton row for one business. */
export function buildBaseRecord(
    path: string,
    featureType: 'search' | 'scrape_by_url',
    meta: RecordMeta = {},
): BusinessRecord {
    return {
        type: 'business',
        featureType,
        platform: 'yell',
        name: '',
        profileUrl: profileUrl(path),
        businessId: extractBusinessId(path),
        businessDetails: false,
        contactDiscovery: false,
        searchKeywords: meta.keyword,
        searchLocation: meta.location,
        searchTaskIndex: meta.taskIndex,
        searchTaskLabel: meta.taskLabel,
        scrapedAt: new Date().toISOString(),
    };
}

/** Apply verified website/contact discovery to a row (never removes data). */
export function applyContactDiscovery(
    record: BusinessRecord,
    found: WebsiteDiscoveryResult,
    phoneHint?: string,
): BusinessRecord {
    const out: BusinessRecord = { ...record, contactDiscovery: true };

    if (found.website) out.website = found.website;
    if (found.websiteDomain) out.websiteDomain = found.websiteDomain;
    if (found.websiteConfidence) out.websiteConfidence = found.websiteConfidence;
    if (found.websiteScore != null) out.websiteScore = found.websiteScore;

    const emails = [...new Set([...(found.emails ?? [])])];
    if (emails.length) {
        out.emails = emails;
        out.email = emails[0];
    }

    const phones = [...new Set([...(found.phones ?? [])].filter(Boolean))];
    const merged = new Set<string>(phones);
    const hint = phoneHint || out.phone;
    if (hint) merged.add(hint);
    if (merged.size) {
        out.phones = [...merged];
        out.phone = out.phone || [...merged][0];
    }

    const socials = Object.fromEntries(
        Object.entries(found.socialMedia ?? {}).filter(([, v]) => Boolean(v)),
    ) as Record<string, string>;
    if (Object.keys(socials).length) {
        out.socials = socials;
        if (socials.facebook) out.facebookUrl = socials.facebook;
        if (socials.instagram) out.instagramUrl = socials.instagram;
        if (socials.linkedin) out.linkedinUrl = socials.linkedin;
        if (socials.twitter) out.twitterUrl = socials.twitter;
    }

    out.scrapedAt = new Date().toISOString();
    return out;
}

/** Rebuild the listing address from a partial row (used by Scrape By URL). */
export function profileUrlFor(value: string): string {
    const path = listingPath(value) || value;
    return profileUrl(path);
}
