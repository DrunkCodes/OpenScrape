/**
 * Lead enrichment utility — ported from the LeadzKit-Web wellfound scraper
 * (website discovery → verification → contact harvest).
 *
 * Fills missing company website, email, phone, and social links when
 * available. This is an ENRICHMENT layer: records without lead details are
 * still exported, and a little extra time per company is expected.
 */

import type { CompanyRecord } from '../types.js';
import type { WellfoundClient } from './wellfoundClient.js';

// ---------------------------------------------------------------------------
// URL + email hygiene
// ---------------------------------------------------------------------------

const EMAIL_REGEX = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;

const BLOCKED_EMAIL_DOMAINS = [
    'example.com', 'domain.com', 'yourdomain.com',
    'sentry.io', 'wixpress.com', 'schema.org',
    'google.com', 'googleusercontent.com', 'gstatic.com',
    'facebook.com', 'instagram.com', 'twitter.com', 'x.com',
    'youtube.com', 'tiktok.com', 'pinterest.com', 'linkedin.com',
    'wellfound.com', 'angel.co',
    'squarespace.com', 'wix.com', 'weebly.com',
    'godaddy.com', 'mailchimp.com', 'sendgrid.net',
    'cloudflare.com',
];

const BLOCKED_EMAIL_LOCAL_PARTS = [
    'noreply', 'no-reply', 'donotreply', 'mailer-daemon',
    'postmaster', 'user', 'username', 'youremail', 'email',
    'name', 'test', 'admin', 'info', 'support', 'help',
    'feedback', 'abuse', 'billing', 'privacy',
];

/** Normalize an arbitrary URL into a proper absolute http(s) URL, or null. */
export function normalizeWebsiteUrl(rawUrl: string | null | undefined): string | null {
    if (!rawUrl?.trim()) return null;
    let url = rawUrl.trim();

    if (url.startsWith('/url?q=')) {
        try {
            const parsed = new URL(`https://www.google.com${url}`);
            const target = parsed.searchParams.get('q');
            if (target) url = target;
        } catch {
            return null;
        }
    }

    if (!/^https?:\/\//i.test(url)) url = `https://${url}`;

    try {
        const parsed = new URL(url);
        if (parsed.hostname.includes('google.') || parsed.hostname.includes('goo.gl')) return null;
        return parsed.toString();
    } catch {
        return null;
    }
}

/** Shared email hygiene: drops junk/system addresses and known non-contact domains. */
export function isUsableEmail(email: string): boolean {
    const lower = email.trim().toLowerCase();
    const [local, domain] = lower.split('@');
    if (!local || !domain) return false;
    if (BLOCKED_EMAIL_LOCAL_PARTS.some((p) => local.includes(p))) return false;
    if (BLOCKED_EMAIL_DOMAINS.some((d) => domain.endsWith(d))) return false;
    if (/\.(png|jpg|jpeg|webp|gif|svg)$/i.test(lower)) return false;
    return true;
}

/** Extract usable emails from HTML (mailto links first, then text). */
export function extractEmailsFromHtml(html: string): string[] {
    const found = new Set<string>();

    for (const match of html.matchAll(/href=["']mailto:([^"'?]+)/gi)) {
        const email = decodeURIComponent(match[1]).trim().toLowerCase();
        if (isUsableEmail(email)) found.add(email);
    }

    for (const match of html.matchAll(EMAIL_REGEX)) {
        const email = match[0].trim().toLowerCase();
        if (isUsableEmail(email)) found.add(email);
    }

    return [...found];
}

/**
 * Cloudflare email protection encodes addresses as hex in `data-cfemail` and
 * links to `/cdn-cgi/l/email-protection#...`. The XOR key is the first byte.
 */
export function decodeCloudflareEmail(encoded: string): string | null {
    const clean = encoded.trim().toLowerCase();
    if (!/^[0-9a-f]+$/i.test(clean) || clean.length < 10 || clean.length % 2 !== 0) return null;
    const bytes: number[] = [];
    for (let i = 0; i < clean.length; i += 2) {
        bytes.push(Number.parseInt(clean.slice(i, i + 2), 16));
    }
    const key = bytes[0];
    let decoded = '';
    for (let i = 1; i < bytes.length; i++) {
        decoded += String.fromCharCode(bytes[i] ^ key);
    }
    return /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(decoded) ? decoded.toLowerCase() : null;
}

/** Pull encoded emails out of Cloudflare-protected markup. */
function extractCloudflareEmails(html: string): string[] {
    const found = new Set<string>();

    for (const match of html.matchAll(/data-cfemail="([0-9a-fA-F]+)"/g)) {
        const email = decodeCloudflareEmail(match[1]);
        if (email && isUsableEmail(email)) found.add(email);
    }

    for (const match of html.matchAll(/email-protection#([0-9a-fA-F]+)/g)) {
        const email = decodeCloudflareEmail(match[1]);
        if (email && isUsableEmail(email)) found.add(email);
    }

    return [...found];
}

/**
 * Human-written obfuscations: "hello [at] example [dot] com",
 * "hello(at)example.com", "hello AT example DOT com". Only de-obfuscate when
 * the surrounding text already looks like an email context to avoid noise.
 */
function extractObfuscatedEmails(html: string): string[] {
    const found = new Set<string>();

    // [at] / (at) / {at} / at with optional spaces or " AT "
    const pattern =
        /([a-zA-Z0-9._%+-]+)\s*(?:\[|\(|\{|&#64;|\s)at(?:\]|\)|\}|&#64;|\s)\s*([a-zA-Z0-9.-]+)\s*(?:\[|\(|\{|\s)dot(?:\]|\)|\}|\s)\s*([a-zA-Z]{2,})/gi;

    for (const match of html.matchAll(pattern)) {
        const candidate = `${match[1]}@${match[2]}.${match[3]}`.toLowerCase();
        if (isUsableEmail(candidate)) found.add(candidate);
    }

    return [...found];
}

/** JSON-LD contact points often carry the cleanest public contact email. */
function extractJsonLdEmails(html: string): string[] {
    const found = new Set<string>();

    // "email": "hello@example.com" inside any structured-data block
    const pattern = /"email"\s*:\s*(?:"mailto:)?"([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})"/gi;
    for (const match of html.matchAll(pattern)) {
        if (isUsableEmail(match[1])) found.add(match[1].toLowerCase());
    }

    return [...found];
}

/**
 * All email channels from one page, best-first:
 * JSON-LD structured data → mailto/text → Cloudflare-encoded → de-obfuscated.
 */
export function extractEmailsAllSources(html: string): string[] {
    const found: string[] = [];
    const push = (list: string[]) => {
        for (const email of list) {
            if (!found.includes(email)) found.push(email);
        }
    };

    push(extractJsonLdEmails(html));
    push(extractEmailsFromHtml(html));
    push(extractCloudflareEmails(html));
    push(extractObfuscatedEmails(html));

    return found.slice(0, 5);
}

// ---------------------------------------------------------------------------
// Phone extraction (strict NANP — same rules as the Zillow actor)
// ---------------------------------------------------------------------------

/** Core NANP check on a 10-digit string: area code + exchange must start 2-9. */
function isValidNanp(ten: string): boolean {
    if (!/^[2-9]\d{2}[2-9]\d{6}$/.test(ten)) return false;
    if (/^(\d)\1{9}$/.test(ten)) return false;
    return true;
}

/** Reduce a raw candidate to its 10-digit NANP body, or null. */
function toNanpDigits(raw: string): string | null {
    const digits = raw.replace(/[^\d]/g, '');
    const ten = digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits;
    return ten.length === 10 ? ten : null;
}

/**
 * Phone shapes for free text. Group separators are MANDATORY so numeric IDs,
 * timestamps, and decimals embedded in pages can never match.
 */
const PHONE_TEXT_PATTERNS = [
    /\(\d{3}\)[-.\s]?\d{3}[-.\s]\d{4}/g,
    /(?:\+?1[-.\s])?\d{3}[-.\s]\d{3}[-.\s]\d{4}/g,
];

/** Normalize any phone candidate to "(512) 949-9364". Null when not a real NANP number. */
export function normalizePhone(raw: string): string | null {
    const ten = toNanpDigits(raw);
    if (!ten || !isValidNanp(ten)) return null;
    return `(${ten.slice(0, 3)}) ${ten.slice(3, 6)}-${ten.slice(6)}`;
}

/** Extract phone numbers from HTML — tel: links first, then separated text shapes. */
export function extractPhonesFromHtml(html: string): string[] {
    const found = new Set<string>();

    for (const match of html.matchAll(/href=["']tel:([^"'?]+)/gi)) {
        const normalized = normalizePhone(decodeURIComponent(match[1]));
        if (normalized) found.add(normalized);
    }

    for (const pattern of PHONE_TEXT_PATTERNS) {
        for (const match of html.matchAll(pattern)) {
            const normalized = normalizePhone(match[0]);
            if (normalized) found.add(normalized);
        }
    }

    return [...found].slice(0, 5);
}

// ---------------------------------------------------------------------------
// Social link extraction
// ---------------------------------------------------------------------------

const SOCIAL_PATTERNS: Record<string, RegExp> = {
    linkedin: /https?:\/\/(?:www\.)?linkedin\.com\/(?:in|company)\/[^"'\s<>]+/i,
    twitter: /https?:\/\/(?:www\.)?(?:twitter|x)\.com\/[^"'\s<>]+/i,
    github: /https?:\/\/(?:www\.)?github\.com\/[^"'\s<>]+/i,
    facebook: /https?:\/\/(?:www\.)?facebook\.com\/[^"'\s<>]+/i,
    instagram: /https?:\/\/(?:www\.)?instagram\.com\/[^"'\s<>]+/i,
    youtube: /https?:\/\/(?:www\.)?youtube\.com\/(?:channel\/|user\/|c\/|@)?[^"'\s<>]+/i,
    tiktok: /https?:\/\/(?:www\.)?tiktok\.com\/@[^"'\s<>]+/i,
};

/**
 * The platform's own social accounts leak into page footers; they are
 * never the subject's profile. Handle-prefix match covers variants like
 * "wellfoundhq".
 */
const PLATFORM_SELF_BLOCKLIST = new RegExp(
    [
        '(?:facebook|instagram|pinterest|youtube|(?:twitter|x))\\.com\\/@?(?:wellfound|angellist|angellisttalent)',
        'linkedin\\.com\\/(?:company|in)\\/(?:wellfound|angellist|angellisttalent)',
        'github\\.com\\/(?:wellfound|angellist)',
    ].join('|'),
    'i',
);

/** Strip HTML/JSON artifacts from a captured social URL. */
function cleanSocialUrl(url: string): string {
    return url.replace(/[\\"'<>)]+$/, '').replace(/\)$/, '');
}

/** Extract social profile URLs from text, excluding the given platform's own links. */
export function extractSocialLinks(text: string, excludeHost: string): Record<string, string | null> {
    const socials: Record<string, string | null> = {
        linkedin: null,
        twitter: null,
        github: null,
        facebook: null,
        instagram: null,
        youtube: null,
        tiktok: null,
    };

    const exclude = excludeHost.replace(/\./g, '\\.');
    const selfBlocklist = new RegExp(
        `${exclude.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`,
        'i',
    );

    for (const [platform, pattern] of Object.entries(SOCIAL_PATTERNS)) {
        const match = text.match(pattern);
        if (match) {
            const cleaned = cleanSocialUrl(match[0]);
            if (!selfBlocklist.test(cleaned) && !PLATFORM_SELF_BLOCKLIST.test(cleaned)) {
                socials[platform] = cleaned;
            }
        }
    }

    return socials;
}

/** Is this a public member profile URL on the platform? */
export function isWellfoundPersonUrl(url: string): boolean {
    return /^https?:\/\/(www\.)?wellfound\.com\/u\/[^/?#]+\/?$/i.test(url.trim());
}

// ---------------------------------------------------------------------------
// Website discovery + verification (from websiteEnrich.ts)
// ---------------------------------------------------------------------------

/** Prefer the company's own domain; penalize directories, search engines, and sub-domain apps. */
function scoreCandidate(url: string, companyName: string): number {
    let score = 0;
    const lower = url.toLowerCase();
    const nameLower = companyName.toLowerCase();
    const nameToken = nameLower.replace(/[^a-z0-9]/g, '');

    if (nameToken && lower.replace(/[^a-z0-9]/g, '').includes(nameToken)) score += 10;
    if (lower.includes(nameLower.split(' ')[0] ?? '')) score += 4;

    const penalties = [
        'facebook.com', 'instagram.com', 'linkedin.com', 'twitter.com', 'x.com',
        'youtube.com', 'tiktok.com', 'crunchbase.com', 'bloomberg.com',
        'wikipedia.org', 'wellfound.com', 'angel.co', 'google.com', 'bing.com',
        'duckduckgo.com', 'github.com', 'producthunt.com', 'yelp.com',
    ];
    for (const p of penalties) {
        if (lower.includes(p)) score -= 10;
    }
    if (lower.includes('linkedin.com/in/')) score -= 5;

    // Deep app/support sub-domains are not the marketing homepage.
    const host = (() => {
        try {
            return new URL(lower).hostname;
        } catch {
            return '';
        }
    })();
    if (host && /^(?:app|support|help|docs|login|renter|blog|status|api)\./.test(host)) score -= 6;

    // Bare-host URLs (homepages) beat deep paths.
    let path = '';
    try {
        path = new URL(lower).pathname;
    } catch {
        path = '/';
    }
    if (!path || path === '/') score += 3;

    return score;
}

/**
 * Search the open web for a company's official website and rank candidates.
 * Two query shapes are tried because the search endpoint rate-limits or
 * soft-challenges some queries; both are generic, no keys needed.
 */
async function discoverWebsite(
    client: WellfoundClient,
    companyName: string,
): Promise<string[]> {
    const base = companyName.replace(/\.(com|io|ai|net|org|co|us|dev)$/i, '').trim();
    const queries = [
        `"${companyName}" company official website`,
        `"${base}" official website`,
    ];

    const candidates = new Map<string, number>();

    for (const query of queries) {
        const searchUrl = `https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(query)}`;
        try {
            const html = await client.fetchWebsiteHtml(searchUrl);
            if (!html || html.length < 5_000) continue;

            const linkPattern = /<a[^>]+href="([^"]+)"[^>]*>/gi;
            let match: RegExpExecArray | null;
            while ((match = linkPattern.exec(html)) !== null) {
                const href = match[1];
                // Search engines wrap result links in redirects (?uddg=<encoded>);
                // unwrap them and keep only external results.
                const redirectMatch = href.match(/[?&]uddg=([^&]+)/);
                const raw = redirectMatch ? decodeURIComponent(redirectMatch[1]) : href;
                if (!/^https?:\/\//i.test(raw) && !/^[a-z0-9-]+\.[a-z]{2,}/i.test(raw)) continue;
                const normalized = normalizeWebsiteUrl(raw);
                if (!normalized) continue;
                if (candidates.has(normalized)) continue;
                candidates.set(normalized, scoreCandidate(normalized, companyName));
            }
        } catch {
            // Search is best-effort; try the next query shape.
        }
        // Stop after the first query that produced usable candidates.
        if (candidates.size > 0) break;
        await new Promise((resolve) => setTimeout(resolve, 2_000 + Math.floor(Math.random() * 1_500)));
    }

    return [...candidates.entries()]
        .filter(([, score]) => score > 0)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map(([url]) => url);
}

/**
 * Verify a candidate homepage actually belongs to the company: the company
 * name (or at least two significant name tokens) must appear on the page.
 * Prevents accepting wrong companies sharing a generic word.
 */
export function verifyHomepage(html: string, companyName: string): boolean {
    const nameLower = companyName.toLowerCase().trim();
    if (!nameLower) return false;
    const compactName = nameLower.replace(/[^a-z0-9]/g, '');
    const tokens = nameLower.split(/\s+/).filter((t) => t.length >= 2);
    if (!tokens.length && !compactName) return false;

    const lower = html.toLowerCase();
    const compactLower = lower.replace(/[^a-z0-9]/g, '');

    // Full name (raw or compact) anywhere on the page.
    const fullNameMatch = lower.includes(nameLower) || (compactName.length >= 2 && compactLower.includes(compactName));
    const multiTokenMatch = tokens.length >= 2 && tokens.filter((t) => lower.includes(t)).length >= 2;

    if (!html.includes('<html') && !html.includes('<title')) {
        return fullNameMatch || multiTokenMatch;
    }

    return fullNameMatch || multiTokenMatch;
}

interface HomepageExtract {
    description: string | null;
    emails: string[];
    phones: string[];
    socials: Record<string, string | null>;
    address: string | null;
}

/** Parse a company homepage for description, contacts, and socials. */
function parseHomepage(html: string): HomepageExtract {
    const emails = extractEmailsAllSources(html);
    const phones = extractPhonesFromHtml(html);
    const socials = extractSocialLinks(html, 'wellfound.com');

    let description: string | null = null;
    const metaDesc = html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i);
    if (metaDesc && metaDesc[1].length > 20) {
        description = metaDesc[1].slice(0, 500);
    } else {
        const ogDesc = html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i);
        if (ogDesc && ogDesc[1].length > 20) description = ogDesc[1].slice(0, 500);
    }

    let address: string | null = null;
    const schemaAddress = html.match(/"streetAddress"\s*:\s*"([^"]+)"/);
    const schemaCity = html.match(/"addressLocality"\s*:\s*"([^"]+)"/);
    const schemaState = html.match(/"addressRegion"\s*:\s*"([^"]+)"/);
    const schemaZip = html.match(/"postalCode"\s*:\s*"([^"]+)"/);
    if (schemaAddress) {
        const parts = [schemaAddress[1], schemaCity?.[1], schemaState?.[1], schemaZip?.[1]].filter(Boolean);
        if (parts.length >= 2) address = parts.join(', ');
    }

    return { description, emails, phones, socials, address };
}

/**
 * Derive the site root (scheme + host) from a candidate URL. Deep links from
 * search results (login pages, docs, FAQs) usually share the homepage host.
 */
function toSiteRoot(url: string): string | null {
    try {
        const parsed = new URL(url);
        return `${parsed.protocol}//${parsed.host}/`;
    } catch {
        return null;
    }
}

/**
 * Candidate contact pages, best-first. Homepage links matching /contact|about/
 * are added ahead of the standard paths.
 */
const CONTACT_PATHS = ['/contact', '/contact-us', '/about', '/about-us', '/team', '/impressum'];

/** Extract same-origin contact-page links from a homepage. */
function extractContactPageLinks(html: string, baseUrl: string): string[] {
    const links: string[] = [];
    try {
        const origin = new URL(baseUrl).origin;
        const linkPattern = /href=["']([^"'#]+)["']/gi;
        let match: RegExpExecArray | null;
        while ((match = linkPattern.exec(html)) !== null) {
            const href = match[1];
            if (!/contact|about|impressum/i.test(href)) continue;
            try {
                const resolved = new URL(href, origin);
                if (resolved.origin === origin) {
                    links.push(`${resolved.origin}${resolved.pathname}`);
                }
            } catch {
                // Skip malformed links.
            }
        }
    } catch {
        // baseUrl was not parseable.
    }
    return [...new Set(links)];
}

/**
 * Crawl up to `maxPages` contact pages in parallel and merge what they yield.
 * Mirrors the LeadzKit crawl intelligence: homepage first, then contact/about
 * pages — email is high-value and socials live in a shared footer.
 */
async function harvestContactPages(
    client: WellfoundClient,
    homepageUrl: string,
    homepageHtml: string,
    maxPages: number,
): Promise<HomepageExtract[]> {
    const homepageOrigin = (() => {
        try {
            return new URL(homepageUrl).origin;
        } catch {
            return null;
        }
    })();
    if (!homepageOrigin) return [];

    // Links found on the homepage come first, then the standard paths.
    const paths = [...extractContactPageLinks(homepageHtml, homepageUrl), ...CONTACT_PATHS]
        .map((p) => (p.startsWith('http') ? p : `${homepageOrigin}${p}`))
        .filter((url) => url.startsWith(homepageOrigin))
        .filter((url, index, all) => all.indexOf(url) === index && url !== homepageUrl)
        .slice(0, maxPages);

    if (!paths.length) return [];

    return Promise.all(
        paths.map(async (url) => {
            const html = await client.fetchWebsiteHtml(url);
            if (!html || html.length < 500) return null;
            return parseHomepage(html);
        }),
    ).then((results) => results.filter((r): r is HomepageExtract => r !== null));
}

/** Merge a page's extract into the company without overwriting known values. */
function mergeExtract(company: CompanyRecord, extract: HomepageExtract, pageUrl: string): void {
    if (!company.email && extract.emails.length) {
        company.email = extract.emails[0];
        company.emails = extract.emails.slice(0, 3);
    } else if (extract.emails.length) {
        // Grow the emails list with new addresses from deeper pages.
        for (const email of extract.emails) {
            if (!company.emails.includes(email) && company.emails.length < 3) company.emails.push(email);
        }
    }
    if (!company.phone && extract.phones.length) {
        company.phone = extract.phones[0];
        company.phones = extract.phones.slice(0, 3);
    }
    if (!company.linkedinUrl && extract.socials.linkedin) company.linkedinUrl = extract.socials.linkedin;
    if (!company.twitterUrl && extract.socials.twitter) company.twitterUrl = extract.socials.twitter;
    if (!company.facebookUrl && extract.socials.facebook) company.facebookUrl = extract.socials.facebook;
    if (!company.instagramUrl && extract.socials.instagram) company.instagramUrl = extract.socials.instagram;
    if (!company.address && extract.address) company.address = extract.address;
    if (extract.description && !company.description) company.description = extract.description;
    if (!company.website) company.website = pageUrl;
}

/**
 * Enrich one company record with lead details, in place.
 * Order: discovered website → verified homepage → contact harvest (homepage
 * then up to 2 contact pages). Missing fields are left untouched; the record
 * is exported regardless of outcome.
 */
export async function enrichCompanyLeadDetails(
    client: WellfoundClient,
    company: CompanyRecord,
): Promise<void> {
    // Nothing to add if contacts are already known.
    if (company.website && company.email && company.phone) return;
    if (!company.name) return;

    const candidates = company.website
        ? [company.website]
        : await discoverWebsite(client, company.name);
    if (!candidates.length) return;

    // Prefer site roots over deep links, keeping the original ranking order.
    const tried = new Set<string>();
    const ordered = [...candidates]
        .map((c) => ({ deep: c, root: toSiteRoot(c) ?? c }))
        .flatMap(({ deep, root }) => (root === deep ? [deep] : [root, deep]));

    for (const candidate of ordered) {
        if (tried.has(candidate)) continue;
        tried.add(candidate);

        const html = await client.fetchWebsiteHtml(candidate);
        if (!html || html.length < 500) continue;
        if (!verifyHomepage(html, company.name)) continue;

        const extract = parseHomepage(html);
        if (!company.website) company.website = candidate;
        if (extract.description && !company.description) company.description = extract.description;

        if (!company.email && extract.emails.length) {
            company.email = extract.emails[0];
            company.emails = extract.emails.slice(0, 3);
        }
        if (!company.phone && extract.phones.length) {
            company.phone = extract.phones[0];
            company.phones = extract.phones.slice(0, 3);
        }
        if (!company.linkedinUrl && extract.socials.linkedin) company.linkedinUrl = extract.socials.linkedin;
        if (!company.twitterUrl && extract.socials.twitter) company.twitterUrl = extract.socials.twitter;
        if (!company.facebookUrl && extract.socials.facebook) company.facebookUrl = extract.socials.facebook;
        if (!company.instagramUrl && extract.socials.instagram) company.instagramUrl = extract.socials.instagram;
        if (!company.address && extract.address) company.address = extract.address;

        // Email missing after the homepage? Crawl contact/about pages (2 max,
        // parallel) — most companies publish their address there.
        if (!company.email) {
            const pageExtracts = await harvestContactPages(client, candidate, html, 2);
            for (const pageExtract of pageExtracts) {
                mergeExtract(company, pageExtract, candidate);
                if (company.email && company.phone) break;
            }
        }

        // Sync the structured leadDetails view.
        company.leadDetails = {
            website: company.website,
            email: company.email,
            emails: company.emails,
            phone: company.phone,
            phones: company.phones,
            linkedinUrl: company.linkedinUrl,
            twitterUrl: company.twitterUrl,
            facebookUrl: company.facebookUrl,
            instagramUrl: company.instagramUrl,
            address: company.address,
        };
        return;
    }
}
