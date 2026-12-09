/**
 * Lead-details enrichment for Bark professionals:
 *  1. Fetch the profile page (about text, categories, rating, review count).
 *  2. Resolve the business website from the profile payload when discoverable.
 *  3. Harvest emails/socials from that website (bounded, best-effort).
 *
 * Bounded and failure-tolerant — a failure keeps the directory row untouched.
 */

import type { BarkClient } from './barkClient.js';
import {
    mergeRecord,
    parseProfileSidebar,
    parseProfileAbout,
    parseProfileReviews,
    extractExternalWebsite,
} from './parse.js';
import type { ProRecord } from '../types.js';
import { crawlSiteForContacts, flattenSocials } from './contacts.js';

const NON_BUSINESS_HOST =
    /bark\.com|trustpilot\.com|typeform\.com|facebook\.com|instagram\.com|linkedin\.com|twitter\.com|x\.com|google\.|youtube\.com|tiktok\.com|pinterest\.com|euob|obseu|yougreencolumn|outbrain|taboola|criteo|doubleclick|adservice|adsystem|adsrvr|rubiconproject|pubmatic|indexww|casalemedia|openx|adnxs|cloudfront\.net/i;

/**
 * Group businesses list several pros, all pointing at the same site. One
 * visit per site per run is enough — re-crawling it would be pure waste.
 * Bounded so a huge run cannot grow it without limit.
 */
const SITE_CACHE_LIMIT = 400;
const siteCache = new Map<string, { emails: string[]; socials: string[]; phones: string[] }>();

/** Exposed for tests and long-lived processes. */
export function resetSiteCache(): void {
    siteCache.clear();
}

function siteKey(website: string): string {
    try {
        return new URL(website).hostname.replace(/^www\./i, '').toLowerCase();
    } catch {
        return website.toLowerCase();
    }
}

/** Enrich one record with lead details (profile page → website → contacts). */
export async function enrichPro(client: BarkClient, rec: ProRecord): Promise<ProRecord> {
    let merged: ProRecord = rec;
    try {
        // Profile page first — most of the row is filled from it.
        const { body, status } = await client.fetchHtml(rec.profileUrl, 'us', { paced: false });
        if (status !== 200 || body.length < 5000) {
            merged = mergeRecord(rec, { detailsFetched: true });
            return merged;
        }

        merged = mergeRecord(rec, {
            ...parseProfileSidebar(body),
            ...parseProfileAbout(body),
            detailsFetched: true,
        });

        const reviews = parseProfileReviews(body);
        if (reviews && reviews.length) merged.cardReviews = reviews;

        // The professional's own site appears in the profile payload when listed.
        let website = merged.website;
        if (!website) {
            const found = extractExternalWebsite(body);
            if (found && !NON_BUSINESS_HOST.test(found)) website = found;
        }
        if (website && NON_BUSINESS_HOST.test(website)) website = undefined;
        // A resolved site must be a clean hostname — anything with markup
        // residue is junk and worse than no website at all.
        if (website && /[<>%]|&[a-z]+;|\.(png|jpe?g|svg|css|js)$/i.test(website)) website = undefined;
        if (website) merged.website = website;

        // Contact hunt needs a website; without one the row is already complete.
        if (!merged.website) return merged;

        // Crawl the professional's own site for emails + socials (once per site).
        try {
            const key = siteKey(merged.website);
            let res = siteCache.get(key);
            if (!res) {
                res = await crawlSiteForContacts(
                    async (url) => {
                        try {
                            const r = await client.fetchSiteHtml(url);
                            return r.body;
                        } catch {
                            return null;
                        }
                    },
                    merged.website,
                    { concurrency: 3, maxCandidates: 2 },
                );
                if (siteCache.size >= SITE_CACHE_LIMIT) siteCache.clear();
                siteCache.set(key, res);
            }
            if (res.emails.length) {
                merged.email = res.emails[0];
                merged.emails = res.emails.slice(0, 5);
            }
            if (res.socials.length) merged.socials = res.socials;
            const flat = flattenSocials(res.socials);
            if (flat.instagram && !merged.instagram) merged.instagram = flat.instagram;
            if (flat.facebook && !merged.facebook) merged.facebook = flat.facebook;
            if (flat.linkedin && !merged.linkedin) merged.linkedin = flat.linkedin;
            if (flat.twitter && !merged.twitter) merged.twitter = flat.twitter;
        } catch {
            /* best effort */
        }
        return merged;
    } catch {
        return rec;
    }
}
