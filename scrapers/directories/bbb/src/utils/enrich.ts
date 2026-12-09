/** Shared enrichment helpers: parallel profile reads and website emails. */

import type { BusinessRecord, RunContext } from '../types.js';
import type { BbbBrowser } from './bbbBrowser.js';
import { mapProfile } from './mapping.js';
import { discoverWebsiteEmails } from './websiteEmails.js';
import { mergeFoundEmails } from './email.js';
import { EMAIL_DISCOVERY_CONCURRENCY, mapWithConcurrency } from './concurrency.js';
import { LogMessages } from './actorLog.js';

/** Fetch full profiles for the given URLs and map them to records, keyed by URL. */
export async function fetchMappedProfiles(
    browser: BbbBrowser,
    urls: readonly string[],
): Promise<Map<string, BusinessRecord>> {
    const mapped = new Map<string, BusinessRecord>();
    const profiles = await browser.fetchProfiles(urls);
    for (const [url, profile] of profiles) mapped.set(url, mapProfile(profile));
    return mapped;
}

/**
 * Best-effort website email discovery for records that carry a website.
 * Runs in a small parallel pool; failures never stop the batch. Returns the
 * number of records that gained at least one new address.
 */
export async function attachWebsiteEmails(
    records: readonly BusinessRecord[],
    enabled: boolean,
    browser: BbbBrowser,
    ctx: RunContext,
): Promise<number> {
    if (!enabled) return 0;
    let enriched = 0;
    await mapWithConcurrency(records, EMAIL_DISCOVERY_CONCURRENCY, async (record) => {
        if (!record.website) return;
        try {
            const emails = await discoverWebsiteEmails(record.website, {
                getProxyUrl: () => browser.proxyUrl(),
            });
            if (!emails.length) return;
            const before = record.emails?.length ?? 0;
            record.emails = mergeFoundEmails(record.emails ?? [], emails);
            if (!record.email) record.email = record.emails[0] ?? null;
            if (record.emails.length > before) enriched += 1;
        } catch {
            ctx.log.warning(LogMessages.emailDiscoveryFailed(record.name ?? 'this business'));
        }
    });
    return enriched;
}
