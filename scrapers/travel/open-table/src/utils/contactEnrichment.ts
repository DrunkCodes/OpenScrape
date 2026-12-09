import * as cheerio from 'cheerio';
import type { OpenTableClient } from '../clients/opentableClient.js';
import type { RestaurantRecord } from '../types.js';
import {
    crawlWebsiteForContacts,
    extractEmailsFromHtml,
    normalizeWebsiteUrl,
} from './email.js';

function canonicalRestaurantUrl(path: string): string {
    if (!path) return path;
    if (path.startsWith('//')) path = `https:${path}`;
    if (path.startsWith('/')) return `https://www.opentable.com${path}`;
    return path.replace(/^https?:\/\/www\.opentable\.[a-z.]+/i, 'https://www.opentable.com');
}

/** Find the restaurant's own website from its OpenTable page. */
export function findWebsiteInHtml(html: string): string | null {
    const $ = cheerio.load(html);
    const candidates: string[] = [];

    $('a[href]').each((_, element) => {
        const href = $(element).attr('href');
        if (!href || !/^https?:\/\//i.test(href)) return;
        const normalized = normalizeWebsiteUrl(href);
        if (normalized) candidates.push(normalized);
    });

    return candidates[0] ?? null;
}

/** Anything that can fetch profile and external pages (client or fetch lane). */
type FetchClient = Pick<OpenTableClient, 'fetchHtml' | 'fetchExternal'>;

/**
 * Enrich a restaurant with its own website and contact details.
 * Best-effort; never throws. Pass `profileHtml` when the profile page was
 * already downloaded so it is not downloaded twice.
 */
export async function enrichRestaurantContacts(
    client: FetchClient,
    record: RestaurantRecord,
    profileHtml?: string | null,
): Promise<void> {
    let pageHtml: string | null = profileHtml ?? null;

    // 1) Discover the restaurant's own website from its profile page.
    if (!record.website && record.url) {
        try {
            if (!pageHtml) pageHtml = await client.fetchHtml(canonicalRestaurantUrl(record.url));
            const website = pageHtml ? findWebsiteInHtml(pageHtml) : null;
            if (website) {
                record.website = website;
                record.websites = [website];
            }
        } catch {
            /* best-effort */
        }
    }

    // 2) Crawl the restaurant's website for emails / social profiles.
    if (record.website) {
        try {
            const contacts = await crawlWebsiteForContacts(record.website, (url) =>
                client.fetchExternal(url),
            );
            if (contacts.websites.length) record.websites = contacts.websites;
            if (contacts.emails.length) {
                record.emails = contacts.emails;
                record.email = contacts.emails[0] ?? null;
            }
            if (contacts.socials.length) record.socials = contacts.socials;
        } catch {
            /* best-effort */
        }
    }

    // 3) Last resort: scrape emails directly from the profile page.
    if (!record.email && pageHtml) {
        const emails = extractEmailsFromHtml(pageHtml);
        if (emails.length) {
            record.emails = emails;
            record.email = emails[0] ?? null;
        }
    }
}
