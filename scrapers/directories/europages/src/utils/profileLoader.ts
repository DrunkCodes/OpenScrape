/**
 * Shared loading helpers used by every feature, so a company is always read and
 * shaped the same way no matter which feature asked for it.
 */
import type { CompanyProfile } from './parse.js';
import { readCompanyPage } from './parse.js';
import type { EuropagesClient } from './europagesClient.js';
import { toCompanyUrl } from './slugs.js';
import { extractContactsFromHtml, type WebsiteContactResult } from './websiteContact.js';

/** Load one complete company record. Returns null when it cannot be read. */
export async function loadProfile(
    client: EuropagesClient,
    target: string | null | undefined,
): Promise<CompanyProfile | null> {
    if (!target) return null;
    const url = toCompanyUrl(String(target));
    if (!url) return null;
    const res = await client.fetchHtml(url);
    if (!res.ok || !res.body) return null;
    return readCompanyPage(res.body, res.finalUrl || url);
}

/** Read a company's own website for publicly published contact details. */
export async function loadWebsiteContacts(
    client: EuropagesClient,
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
