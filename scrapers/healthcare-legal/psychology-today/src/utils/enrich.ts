/**
 * Lead-details enrichment ported from the proven LeadzKit Psychology Today
 * implementation:
 *  1. Fetch the profile page (phone, address, credentials, practice name).
 *  2. Resolve the practice website from the directory's interstitial page.
 *  3. Harvest emails/socials from that website (bounded, best-effort).
 *
 * Bounded and failure-tolerant — a failure keeps the directory row untouched.
 */

import type { PtClient } from './ptClient.js';
import { mergeRecord, parseProfileHtml, extractExternalWebsite } from './parse.js';
import type { TherapistRecord } from '../types.js';
import { crawlSiteForContacts, flattenSocials } from './contacts.js';

const NON_PRACTICE_HOST =
    /psychologytoday\.com|healthprofs\.com|growtherapy\.com|wellnite\.co|findoctave\.com|headway\.co|beacons\.ai|goodtherapy\.org|zocdoc\.com|vitals\.com|webmd\.com|doximity\.com|sussexdirectories\.com|networktherapy\.com|therapyden\.com|opencounseling\.com|inclusivetherapists\.com|psychology\.com|indeed\.com|linkedin\.com|facebook\.com|instagram\.com|google\./i;

/**
 * Group practices list several clinicians, all pointing at the same site. One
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
export async function enrichProfile(
    client: PtClient,
    rec: TherapistRecord,
): Promise<TherapistRecord> {
    try {
        const { body, status } = await client.fetchHtml(rec.profileUrl);
        if (status !== 200 || body.length < 5000) return rec;
        const merged = mergeRecord(rec, parseProfileHtml(body, rec));

        // The directory hides the real site behind an interstitial page.
        if (merged.website && /psychologytoday\.com/i.test(merged.website) && merged.profileId) {
            try {
                const interstitial = `https://www.psychologytoday.com/us/profile/${encodeURIComponent(merged.profileId)}/website`;
                const r = await client.fetchHtml(interstitial);
                const site = extractExternalWebsite(r.body);
                if (site) merged.website = site;
                else delete merged.website;
                // A resolved site must be a clean hostname — anything with
                // markup residue is junk and worse than no website at all.
                if (merged.website && /[<>%]|&[a-z]+;|\.(png|jpe?g|svg|css|js)$/i.test(merged.website)) {
                    delete merged.website;
                }
            } catch {
                delete merged.website;
            }
        } else if (merged.website && /psychologytoday\.com/i.test(merged.website)) {
            delete merged.website;
        }
        if (merged.website && NON_PRACTICE_HOST.test(merged.website)) {
            delete merged.website;
        }

        // Crawl the professional's own site for emails + socials (once per site).
        if (merged.website && !NON_PRACTICE_HOST.test(merged.website) && !merged.email) {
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
                        { concurrency: 2, maxCandidates: 3 },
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
        }
        return merged;
    } catch {
        return rec;
    }
}
