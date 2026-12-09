/**
 * One visit to a practice's own website, shared by every lead-detail path.
 *
 * A visit reuses a single sticky exit for every page it reads and reads its
 * candidate pages in parallel, so contacts arrive in one cycle instead of a
 * chain of separate ones. Failures are best-effort: a site that cannot be read
 * never affects the row that was already collected.
 */
import type { FindLawClient } from './findlawClient.js';
import { crawlSiteForContacts } from './emailHunt.js';
import { SITE_CRAWL_CONCURRENCY } from './concurrency.js';

export interface SiteContacts {
    emails: string[];
    socials: string[];
    phones: string[];
}

export async function visitSite(client: FindLawClient, website: string): Promise<SiteContacts | null> {
    try {
        return await crawlSiteForContacts(client.openSiteVisit(), website, {
            concurrency: SITE_CRAWL_CONCURRENCY,
        });
    } catch {
        return null;
    }
}

/** Merge a visit's contacts into a row — existing values are never overwritten. */
export function applySiteContacts<T extends { email: string | null; socials: string[] | null }>(
    record: T,
    site: SiteContacts | null,
): T {
    if (!site) return record;
    if (site.emails.length && !record.email) record.email = site.emails[0];
    if (site.socials.length) {
        record.socials = [...new Set([...(record.socials ?? []), ...site.socials])];
    }
    return record;
}
