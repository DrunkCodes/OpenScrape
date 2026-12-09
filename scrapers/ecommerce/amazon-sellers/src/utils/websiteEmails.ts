import type { HttpClient } from './httpClient.js';
import { extractEmailsFromHtml } from './email.js';
import { cleanText } from './parsing.js';
import { mapWithConcurrency } from './concurrency.js';

const SOCIAL_DOMAINS = [
    'facebook.com', 'instagram.com', 'twitter.com', 'x.com', 'youtube.com', 'tiktok.com',
    'linkedin.com', 'pinterest.com', 'wa.me', 'whatsapp.com', 't.me', 'discord.gg', 'reddit.com',
    'amazon.', 'amzn.to', 'amzn.eu', 'apple.com', 'play.google.com', 'goo.gl', 'bit.ly',
];

const CONTACT_PATH_HINTS = /(contact|about|impressum|kontakt|support|help|reach|connect|get-in-touch|customer)/i;

const FALLBACK_PATHS = [
    '/contact', '/contact-us', '/pages/contact', '/pages/contact-us',
    '/about', '/about-us', '/pages/about-us', '/impressum', '/pages/impressum',
];

export interface WebsiteEmailResult {
    emails: string[];
    pagesChecked: number;
}

function normalizeWebsiteUrl(rawUrl: string | null | undefined): string | null {
    if (!rawUrl?.trim()) return null;
    let url = rawUrl.trim();
    if (!/^https?:\/\//i.test(url)) url = `https://${url}`;
    try {
        const parsed = new URL(url);
        if (!parsed.hostname.includes('.')) return null;
        return parsed.toString();
    } catch {
        return null;
    }
}

function sameHost(url: string, host: string): boolean {
    try {
        return new URL(url).hostname.replace(/^www\./, '') === host.replace(/^www\./, '');
    } catch {
        return false;
    }
}

function isExternalOrSocial(url: string): boolean {
    const lower = url.toLowerCase();
    return SOCIAL_DOMAINS.some((d) => lower.includes(d));
}

/**
 * Visit a seller's website and try to find contact emails:
 * 1. Homepage (mailto links, plain-text emails, platform-encoded emails).
 * 2. Internal contact/about/impressum-like pages discovered on the homepage.
 * 3. A few common fallback paths used by storefront platforms.
 */
export async function harvestEmailsFromWebsite(
    client: HttpClient,
    rawWebsiteUrl: string,
    options: { country: string; maxPages?: number; timeoutMs?: number },
): Promise<WebsiteEmailResult> {
    const maxPages = Math.max(1, options.maxPages ?? 4);
    const homepage = normalizeWebsiteUrl(rawWebsiteUrl);
    if (!homepage) return { emails: [], pagesChecked: 0 };

    const sessionId = `web${Math.random().toString(36).slice(2, 8)}`;
    let pagesChecked = 0;
    const emails = new Set<string>();
    let host: string;
    try {
        host = new URL(homepage).hostname;
    } catch {
        return { emails: [], pagesChecked: 0 };
    }

    const fetchPage = async (url: string): Promise<string | null> => {
        try {
            return await client.fetchHtml(url, {
                country: options.country as never,
                sessionId,
                timeoutMs: options.timeoutMs ?? 12_000,
                maxRetries: 2,
            });
        } catch {
            return null;
        }
    };

    const homepageHtml = await fetchPage(homepage);
    pagesChecked += 1;
    if (!homepageHtml) return { emails: [], pagesChecked };

    for (const email of extractEmailsFromHtml(homepageHtml)) emails.add(email);

    // Discover promising internal links from the homepage.
    const candidateLinks = new Set<string>();
    const linkPattern = /href=["']([^"'#]+)["'][^>]*>([^<]{0,60})/gi;
    for (const match of homepageHtml.matchAll(linkPattern)) {
        const href = match[1];
        const text = cleanText(match[2]) ?? '';
        try {
            const resolved = new URL(href, homepage).toString();
            if (!/^https?:/i.test(resolved)) continue;
            if (!sameHost(resolved, host)) continue;
            if (isExternalOrSocial(resolved)) continue;
            const looksLikeContact = CONTACT_PATH_HINTS.test(resolved) || CONTACT_PATH_HINTS.test(text);
            if (looksLikeContact) candidateLinks.add(resolved.split('?')[0]);
        } catch {
            /* skip malformed href */
        }
    }

    // Add fallback paths, but only fetch until maxPages total.
    const queue = [...candidateLinks, ...FALLBACK_PATHS.map((p) => `https://${host}${p}`)]
        .filter((u) => u !== homepage)
        .slice(0, maxPages - 1);

    const results = await mapWithConcurrency(queue, 3, async (url) => ({ url, html: await fetchPage(url) }));
    for (const result of results) {
        if (!result.html) continue;
        pagesChecked += 1;
        for (const email of extractEmailsFromHtml(result.html)) emails.add(email);
    }

    return { emails: [...emails], pagesChecked };
}
