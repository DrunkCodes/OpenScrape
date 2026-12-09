import * as cheerio from 'cheerio';
import { gotScraping } from 'got-scraping';

const EMAIL_REGEX = /[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/g;

const SKIP_DOMAINS = new Set([
    'example.com', 'test.com', 'email.com', 'sentry.io', 'googleapis.com',
    'google.com', 'facebook.com', 'twitter.com', 'instagram.com',
    'yelp.com', 'opentable.com', 'realtor.com', 'zillow.com',
    'cloudflare.com', 'akamai.net', 'optimizely.com', 'segment.io',
]);

function isValidEmail(email: string): boolean {
    const lower = email.toLowerCase();
    const domain = lower.split('@')[1];
    if (!domain) return false;
    if (SKIP_DOMAINS.has(domain)) return false;
    if (domain.endsWith('.png') || domain.endsWith('.jpg') || domain.endsWith('.gif')) return false;
    return true;
}

function deduplicateEmails(emails: string[]): string[] {
    const seen = new Set<string>();
    return emails.filter((e) => {
        const lower = e.toLowerCase();
        if (seen.has(lower)) return false;
        seen.add(lower);
        return true;
    });
}

export async function extractEmailFromUrl(
    url: string,
    options?: { proxyUrl?: string; timeoutMs?: number },
): Promise<string | null> {
    try {
        const response = await gotScraping({
            url,
            timeout: { request: options?.timeoutMs ?? 15_000 },
            retry: { limit: 1 },
            throwHttpErrors: false,
            useHeaderGenerator: true,
            headerGeneratorOptions: { browsers: [{ name: 'safari', minVersion: 17 }] },
            http2: false,
        });

        const status = response.statusCode ?? 0;
        if (status >= 400) return null;

        const html = String(response.body ?? '');
        if (html.length < 200) return null;

        return extractEmailFromHtml(html);
    } catch {
        return null;
    }
}

export function extractEmailFromHtml(html: string): string | null {
    const $ = cheerio.load(html);
    const allEmails: string[] = [];

    $('a[href^="mailto:"]').each((_: any, el: any) => {
        const href = $(el).attr('href') || '';
        const email = href.replace('mailto:', '').split('?')[0].trim();
        if (email) allEmails.push(email);
    });

    const text = $.text();
    const textEmails = text.match(EMAIL_REGEX) || [];
    allEmails.push(...textEmails);

    const patterns = [
        /mailto:\s*([a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,})/gi,
        /contact(?:\s*email)?\s*(?:[:=])\s*([a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,})/gi,
        /email\s*(?:[:=])\s*([a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,})/gi,
    ];

    for (const pattern of patterns) {
        const matches = html.matchAll(pattern);
        for (const match of matches) {
            if (match[1]) allEmails.push(match[1]);
        }
    }

    $('script[type="application/ld+json"]').each((_: any, el: any) => {
        try {
            const data = JSON.parse($(el).text());
            if (data.email) allEmails.push(data.email);
            if (data.contactPoint?.email) allEmails.push(data.contactPoint.email);
        } catch { /* ignore */ }
    });

    $('meta[name="email"], meta[property="email"]').each((_: any, el: any) => {
        const content = $(el).attr('content');
        if (content) allEmails.push(content);
    });

    const validEmails = allEmails.filter(isValidEmail);
    const unique = deduplicateEmails(validEmails);
    return unique.length > 0 ? unique[0] : null;
}