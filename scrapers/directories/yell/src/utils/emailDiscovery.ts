/**
 * Best-effort email discovery from a business's own website.
 *
 * The actor already captures each business's website from its listing, so this
 * reuses that link instead of running the heavier website-discovery pipeline. It
 * reads the homepage first and only reaches for the usual contact pages when no
 * address is on the homepage yet, so a found email costs a single read. Failures
 * are swallowed — a row is always exported.
 */
import type { BusinessRecord } from '../types.js';
import type { YellClient } from './yellClient.js';
import { readWebsiteContacts } from './websiteDiscovery.js';

/**
 * Add a publicly listed contact email from the business's own known website.
 * Returns the row unchanged when there is no website, an address already, or
 * nothing readable on the site.
 */
export async function discoverEmailsFromWebsite(
    client: YellClient,
    record: BusinessRecord,
): Promise<BusinessRecord> {
    if (!record.website) return record;
    // Lead details may have already read this site and added an address.
    if (record.emails?.length) return record;

    const found = await readWebsiteContacts(client, record.website, { emails: true, phones: false });

    const out: BusinessRecord = { ...record, emailDiscovery: true };
    if (!found) return out;
    if (!out.websiteDomain) out.websiteDomain = found.websiteDomain;

    // Keep any address the listing already gave us and append what the site adds.
    const emails = [...new Set([...(out.emails ?? []), ...found.emails])];
    if (emails.length) {
        out.emails = emails;
        out.email = out.email || emails[0];
    }
    return out;
}
