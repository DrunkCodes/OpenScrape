/**
 * Contact extraction ported from the proven LeadzKit emailHunt engine:
 * obfuscation-aware email discovery, social profile extraction, and a bounded
 * same-domain contact-page lookup on the business's own website.
 */

import * as cheerio from 'cheerio';
import type { BusinessRecord } from '../types.js';
import type { GelbeSeitenClient } from './gelbeSeitenClient.js';

const EMAIL_PATTERN = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;

const BLOCKED_EMAIL_FRAGMENTS = [
    'example.com',
    'domain.com',
    'yourdomain.com',
    'sentry.io',
    'wixpress.com',
    'schema.org',
    'google.com',
    'googleusercontent.com',
    'gstatic.com',
    'facebook.com',
    'instagram.com',
    'twitter.com',
    'youtube.com',
    'linkedin.com',
    'yelp.com',
    'gelbeseiten.de',
    'it2media.de',
    'cloudflare.com',
    'akamai.net',
    'akamaized.net',
    'amazonaws.com',
    'wix.com',
    'klaviyo.com',
    'mailchimp.com',
    'zendesk.com',
    'intercom.io',
    'freshdesk.com',
    'godaddy.com',
    'networksolutions.com',
    'namecheap.com',
    'bluehost.com',
    'hostgator.com',
    'siteground.com',
    'squarespace.com',
];

const BLOCKED_LOCAL_PARTS = [
    'noreply',
    'no-reply',
    'donotreply',
    'mailer-daemon',
    'postmaster',
    'user',
    'username',
    'youremail',
    'email',
    'name',
    'u00',
    'accessibility',
    'webmaster',
    'sentry',
    'test',
    'filler',
    'placeholder',
    'johndoe',
    'janedoe',
    'sample',
];

const SOCIAL_HOSTS = [
    'facebook.com',
    'instagram.com',
    'linkedin.com',
    'twitter.com',
    'x.com',
    'youtube.com',
    'tiktok.com',
    'pinterest.com',
];

/** Extract emails from any page, obfuscation-aware, junk-filtered. */
export function extractEmails(html: string): string[] {
    const found = new Set<string>();

    // 1) Plain text matches
    for (const m of html.matchAll(EMAIL_PATTERN)) {
        const email = m[0].toLowerCase().replace(/[.,;:)]+$/, '');
        const [local, domain] = email.split('@');
        if (!local || !domain) continue;
        if (BLOCKED_EMAIL_FRAGMENTS.some((f) => domain.includes(f))) continue;
        if (BLOCKED_LOCAL_PARTS.some((p) => local.startsWith(p))) continue;
        if (/\.(png|jpe?g|gif|webp|svg|css|js)$/.test(domain)) continue;
        found.add(email);
    }

    // 2) Cloudflare email-protection decoding
    for (const m of html.matchAll(/data-cfemail="([0-9a-f]+)"/gi)) {
        try {
            const hex = m[1];
            const key = Number.parseInt(hex.slice(0, 2), 16);
            let dec = '';
            for (let i = 2; i < hex.length; i += 2) {
                dec += String.fromCharCode(Number.parseInt(hex.slice(i, i + 2), 16) ^ key);
            }
            const email = dec.toLowerCase();
            const domain = email.split('@')[1] ?? '';
            if (email.includes('@') && !BLOCKED_EMAIL_FRAGMENTS.some((f) => domain.includes(f))) {
                found.add(email);
            }
        } catch {
            /* ignore malformed */
        }
    }

    return [...found];
}

/** Collect social profile URLs from any page. */
export function extractSocials(html: string, siteHost?: string): string[] {
    const found = new Set<string>();
    for (const m of html.matchAll(/https?:\/\/[^"'\s<>]+/g)) {
        const url = m[0].replace(/["'<>]+$/, '');
        if (!SOCIAL_HOSTS.some((h) => url.includes(h))) continue;
        // Skip the directory's own social presence and embedded players.
        if (/gelbeseiten|youtube\.com\/embed|player\.|\/embed\//i.test(url)) continue;
        // Only actual profile pages (no /sharer or /share links).
        if (/\/sharer|\/share\?|\/intent\//i.test(url)) continue;
        found.add(url.split('?')[0]);
    }
    void siteHost;
    return [...found].slice(0, 8);
}

/** True when a URL is a social profile (never treated as the business website). */
export function isSocialUrl(url: string): boolean {
    return SOCIAL_HOSTS.some((h) => url.includes(h));
}

/** Find a same-site contact/impressum path from homepage links. */
function findContactPath(homeHtml: string): string | undefined {
    try {
        const $ = cheerio.load(homeHtml);
        for (const sel of ['a[href*="kontakt"]', 'a[href*="impressum"]', 'a[href*="contact"]']) {
            const href = $(sel).first().attr('href');
            if (!href) continue;
            if (/^https?:\/\//i.test(href)) continue; // only same-site relative paths here
            if (/^\//.test(href)) return href;
        }
    } catch {
        /* ignore */
    }
    return undefined;
}

/**
 * Lead enrichment: fetch the business's own website home + one contact page
 * and hunt for emails and social profiles.
 */
export async function enrichFromWebsite(
    client: GelbeSeitenClient,
    rec: BusinessRecord,
): Promise<Partial<BusinessRecord>> {
    const out: Partial<BusinessRecord> = {};
    if (!rec.website) return out;

    let body = '';
    try {
        const res = await client.fetchSiteHtml(rec.website);
        if (res.status === 200) body = res.body;
    } catch {
        /* site unreachable — enrichment is best-effort */
    }
    if (!body) return out;

    // One bounded follow-up on a same-site contact page when linked.
    const contactPath = findContactPath(body);
    if (contactPath) {
        try {
            const u = new URL(rec.website);
            const res = await client.fetchSiteHtml(`${u.origin}${contactPath}`);
            if (res.status === 200) body += res.body;
        } catch {
            /* ignore */
        }
    }

    const emails = extractEmails(body);
    if (emails.length) {
        out.emails = emails;
        out.email = emails[0];
    }

    const socials = extractSocials(body);
    if (socials.length) {
        out.socials = socials;
        out.instagram = socials.find((u) => /instagram\.com/i.test(u));
        out.facebook = socials.find((u) => /facebook\.com/i.test(u));
        out.linkedin = socials.find((u) => /linkedin\.com/i.test(u));
        out.twitter = socials.find((u) => /(twitter\.com|x\.com)/i.test(u));
        // Drop the directory's own profiles from the merged socials list.
        if (out.instagram?.includes('gelbe.seiten') || out.instagram?.includes('gelbeseiten')) {
            out.instagram = undefined;
            out.socials = out.socials.filter((u) => !/instagram\.com/i.test(u) || !/gelbe\.seiten|gelbeseiten/i.test(u));
        }
    }

    return out;
}
