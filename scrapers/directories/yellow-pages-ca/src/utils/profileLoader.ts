/**
 * Shared loading helpers used by every feature, so a business is always read
 * and shaped the same way no matter which feature asked for it.
 */
import type { BusinessProfile } from './parse.js';
import { parseBusinessPage } from './parse.js';
import type { YellowPagesCaClient } from './yellowPagesCaClient.js';
import { listingUrlFor } from './slugs.js';
import { extractContactsFromHtml, type WebsiteContactResult } from './websiteContact.js';

/** Load one complete business record. Returns null when it cannot be read. */
export async function loadProfile(
    client: YellowPagesCaClient,
    target: string | null | undefined,
): Promise<BusinessProfile | null> {
    if (!target) return null;
    const url = /^https?:\/\//i.test(target) ? target : listingUrlFor(target);
    const res = await client.fetchHtml(url);
    if (!res.ok || !res.body) return null;
    return parseBusinessPage(res.body, res.finalUrl || url);
}

/** Read a business's own website for publicly published contact details. */
export async function loadWebsiteContacts(
    client: YellowPagesCaClient,
    website: string | null | undefined,
): Promise<WebsiteContactResult | null> {
    if (!website) return null;
    try {
        const html = await client.fetchExternalHtml(website);
        if (!html) return null;
        return extractContactsFromHtml(html);
    } catch {
        return null;
    }
}
