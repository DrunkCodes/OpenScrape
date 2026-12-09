/**
 * Best-effort contact-email discovery on a business's own website.
 * Only plain contact addresses are kept; junk and platform addresses are
 * dropped. Failures return the row unchanged.
 */
import * as cheerio from 'cheerio';
import type { BusinessRecord } from '../types.js';
import type { ThomsonLocalClient } from './thomsonlocalClient.js';

const EMAIL_RE = /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi;

/** Common run-on suffixes when an address sits against body copy (e.g. "…sky.complumbing"). */
const COMMON_TLDS = [
    'co.uk', 'com', 'net', 'org', 'info', 'biz', 'io', 'me', 'co', 'uk',
    'ltd', 'plc', 'email', 'agency', 'company', 'services', 'solutions', 'group',
];

/** Trim body-copy run-ons off a raw match ("user@sky.complumbing" → "user@sky.com"). */
function fixRunOn(raw: string): string {
    const at = raw.lastIndexOf('@');
    if (at < 0) return raw;
    const domain = raw.slice(at + 1).toLowerCase();
    const dot = domain.indexOf('.');
    if (dot < 0) return raw;
    const tld = domain.slice(dot + 1);
    if (tld.length <= 6) return raw.toLowerCase();
    for (const known of COMMON_TLDS) {
        if (tld.startsWith(known) && tld.length > known.length) {
            return `${raw.slice(0, at + 1)}${domain.slice(0, dot + 1 + known.length)}`;
        }
    }
    return raw.toLowerCase();
}

const JUNK_SUFFIXES = [
    '.png', '.jpg', '.jpeg', '.gif', '.svg', '.webp', '.css', '.js',
];

function isJunkEmail(email: string): boolean {
    const lower = email.toLowerCase();
    if (JUNK_SUFFIXES.some((s) => lower.endsWith(s))) return true;
    if (/^(example|test|sample|noreply|no-reply|donotreply)@/i.test(lower)) return true;
    if (/sentry|wixpress|schemas|блица/i.test(lower)) return true;
    return false;
}

function candidatePaths(): string[] {
    return ['/contact', '/contact-us', '/about', '/about-us', '/'];
}

/** Read the business's own website for a contact email. */
export async function discoverEmailsFromWebsite(
    client: ThomsonLocalClient,
    record: BusinessRecord,
): Promise<BusinessRecord> {
    if (!record.website) return record;
    let base: string;
    try {
        base = new URL(record.website).origin;
    } catch {
        return record;
    }

    const found = new Map<string, string>();
    for (const path of candidatePaths()) {
        if (found.size >= 3) break;
        const html = await client.fetchExternalHtml(`${base}${path}`).catch(() => null);
        if (!html) continue;
        const $ = cheerio.load(html);
        $('script, style, noscript').remove();
        const text = $.text();
        for (const m of text.match(EMAIL_RE) ?? []) {
            const email = fixRunOn(m);
            if (!isJunkEmail(email) && !found.has(email)) found.set(email, email);
            if (found.size >= 3) break;
        }
        // mailto links are the highest-signal source
        $('a[href^="mailto:"]').each((_, a) => {
            const href = ($(a).attr('href') || '').replace(/^mailto:/i, '').split('?')[0].trim().toLowerCase();
            if (href && !isJunkEmail(href)) {
                EMAIL_RE.lastIndex = 0;
                if (EMAIL_RE.test(href)) found.set(fixRunOn(href), fixRunOn(href));
            }
        });
        if (found.size) break;
    }

    if (!found.size) return record;
    const emails = [...found.values()].slice(0, 3);
    const merged = new Set([...(record.emails ?? []), ...emails]);
    return {
        ...record,
        emails: [...merged],
        email: record.email ?? emails[0],
        emailDiscovery: true,
    };
}
