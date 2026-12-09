/**
 * Finds email addresses on a business website. Plain HTTP with browser-like
 * TLS fingerprints — fast, parallel-safe, and independent from the profile
 * session. Bounded to two page fetches per site so one slow website can never
 * stall a batch.
 */

import { gotScraping } from 'got-scraping';
import { extractEmailsFromHtml, normalizeWebsiteUrl } from './email.js';

const FETCH_TIMEOUT_MS = 4_000;
/** A failed homepage is only retried over http when it failed fast. */
const FAST_FAILURE_MS = 3_000;
const CONTACT_PATHS = ['/contact', '/contact-us'];

const UA =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export interface WebsiteEmailOptions {
    getProxyUrl: () => Promise<string | undefined>;
}

async function fetchHtml(url: string, opts: WebsiteEmailOptions): Promise<string | null> {
    const proxyUrl = await opts.getProxyUrl().catch(() => undefined);
    try {
        const res = await gotScraping({
            url,
            proxyUrl,
            headers: {
                'User-Agent': UA,
                Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                'Accept-Language': 'en-US,en;q=0.9',
            },
            responseType: 'text',
            timeout: { request: FETCH_TIMEOUT_MS },
            throwHttpErrors: false,
            followRedirect: true,
            retry: { limit: 0 },
        });
        if (res.statusCode >= 400) return null;
        const contentType = String(res.headers['content-type'] ?? '').toLowerCase();
        const body = typeof res.body === 'string' ? res.body : '';
        if (!body) return null;
        if (!contentType.includes('html') && !/<(html|body|a\s|div)/i.test(body.slice(0, 3000))) return null;
        return body;
    } catch {
        return null;
    }
}

/**
 * Attempt to find emails on the business website. Returns [] when no website
 * is available, the site blocks the request, or no usable address is published.
 */
export async function discoverWebsiteEmails(
    website: string | null | undefined,
    opts: WebsiteEmailOptions,
): Promise<string[]> {
    const root = normalizeWebsiteUrl(website);
    if (!root) return [];

    // Homepage first.
    const started = Date.now();
    let html = await fetchHtml(root, opts);
    if (!html && root.startsWith('https://') && Date.now() - started < FAST_FAILURE_MS) {
        // Legacy small-business sites are often HTTP-only.
        html = await fetchHtml(`http://${root.slice('https://'.length)}`, opts);
    }

    const found = new Set<string>();
    if (html) {
        for (const email of extractEmailsFromHtml(html)) found.add(email);
    }
    if (found.size || !html) return [...found];

    // Nothing on the homepage: one contact page, nothing more.
    for (const path of CONTACT_PATHS) {
        let contact: string | null = null;
        try {
            contact = new URL(path, root).toString();
        } catch {
            contact = null;
        }
        if (!contact) continue;
        const contactHtml = await fetchHtml(contact, opts);
        if (!contactHtml) continue;
        for (const email of extractEmailsFromHtml(contactHtml)) found.add(email);
        break;
    }

    return [...found];
}
