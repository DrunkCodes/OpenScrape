/**
 * emailHunt — shared website contact discovery for the Avvo actor.
 *
 * Extracts emails, social profiles, and phones from HTML, handling common
 * hiding tricks (Cloudflare protection, obfuscation, tag-splitting).
 * Pure and dependency-free.
 */

const EMAIL_PATTERN = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;

const BLOCKED_EMAIL_FRAGMENTS = [
    'example.com', 'domain.com', 'yourdomain.com',
    'sentry.io', 'wixpress.com', 'schema.org',
    'google.com', 'googleusercontent.com', 'gstatic.com',
    'facebook.com', 'instagram.com', 'twitter.com', 'x.com',
    'youtube.com', 'tiktok.com', 'pinterest.com', 'linkedin.com',
    'avvo.com',
    'squarespace.com', 'wix.com', 'weebly.com',
    'godaddy.com', 'mailchimp.com', 'sendgrid.net',
    'cloudflare.com', 'akamai.net', 'akamaized.net', 'amazonaws.com',
];

const TLD_LIST = [
    'com', 'net', 'org', 'io', 'co', 'us', 'info', 'biz', 'me', 'tv', 'ca',
    'uk', 'de', 'fr', 'it', 'es', 'au', 'mx', 'br', 'in', 'dev', 'app',
    'cloud', 'ai', 'site', 'store', 'xyz', 'online', 'agency', 'law',
    'legal', 'firm', 'solutions', 'services', 'digital', 'design',
];

const BLOCKED_LOCAL_PARTS = [
    'noreply', 'no-reply', 'donotreply', 'mailer-daemon', 'postmaster',
    'user', 'username', 'youremail', 'email', 'name', 'test', 'example',
];

/**
 * Free consumer mailboxes. A business is reachable at its own domain, so a
 * generic role address here is a template artifact ("info@gmail.com"), not a
 * lead. Personal addresses at these providers are still kept.
 */
const CONSUMER_MAILBOX_DOMAINS = /^(gmail|googlemail|yahoo|ymail|hotmail|outlook|live|msn|aol|icloud|me|mac|gmx|yandex|protonmail|proton)\./i;
const GENERIC_ROLE_LOCAL_PARTS = /^(info|contact|admin|support|office|hello|mail|email|sales|team|help|enquiries|enquiry|inquiries|inquiry|webmaster|service|services)$/i;

/** Bracketed obfuscation: info [at] domain [dot] com */
const OBFUSCATED_EMAIL_PATTERN =
    /([a-zA-Z0-9._%+-]+)\s*(?:\[at\]|\(at\)|\{at\}|<at>)\s*([a-zA-Z0-9.-]+)\s*(?:\[dot\]|\(dot\)|\{dot\}|<dot>)\s*([a-zA-Z]{2,})/g;

/** Space-obfuscated: "sales @ acmeplumbing.com" */
const SPACED_EMAIL_PATTERN =
    /([a-zA-Z0-9._%+-]+)\s*@\s*([a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*)\s*\.\s*([a-zA-Z]{2,})/g;

/** Same-domain pages that commonly hold contact details */
const CONTACT_LINK_HIGH =
    /(?:contact|kontakt|impressum|reach|get-in-touch|enquir|contacto|customer-service|help-center|support-center)/i;
const CONTACT_LINK_MED =
    /(?:\babout\b|\bteam\b|who-we-are|locations?|stores?|branches?|find-us|hours|visit|directions|\bsupport\b|faq|frequently|help|legal|terms|privacy|policy|attorneys?|lawyers?)/i;

function decodeHtmlEntities(raw: string): string {
    return raw
        .replace(/&#x([0-9a-f]{2,6});/gi, (_, hex: string) => {
            try {
                return String.fromCodePoint(parseInt(hex, 16));
            } catch {
                return '';
            }
        })
        .replace(/&#(\d{2,7});/g, (_, dec: string) => {
            try {
                return String.fromCodePoint(Number(dec));
            } catch {
                return '';
            }
        })
        .replace(/&commat;/gi, '@')
        .replace(/&period;/gi, '.')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&');
}

/** Cloudflare email protection decodes data-cfemail attributes. */
function decryptCfEmails(html: string): string[] {
    const out: string[] = [];
    for (const m of html.matchAll(/data-cfemail=["']([0-9a-fA-F]+)["']/g)) {
        const hex = m[1];
        try {
            const bytes = (hex.match(/.{1,2}/g) || []).map((b) => parseInt(b, 16));
            if (bytes.length < 2) continue;
            const key = bytes[0];
            let email = '';
            for (let i = 1; i < bytes.length; i++) email += String.fromCharCode(bytes[i] ^ key);
            if (isUsableEmail(email)) out.push(email.toLowerCase().trim());
        } catch {
            /* malformed — skip */
        }
    }
    return out;
}

/** schema.org JSON-LD contactPoint.email */
function extractJsonLdEmails(html: string): string[] {
    const out: string[] = [];
    for (const m of html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
        for (const em of m[1].matchAll(/"email"\s*:\s*"([^"]+)"/gi)) {
            const email = normalizeEmailCandidate(em[1]);
            if (isUsableEmail(email)) out.push(email);
        }
    }
    return out;
}

function normalizeEmailCandidate(raw: string): string {
    let email = decodeURIComponent(raw).trim().toLowerCase();
    email = email.replace(/^[\s%20]+/, '');
    return email;
}

function isUsableEmail(email: string): boolean {
    const lower = normalizeEmailCandidate(email);
    const [local, domain] = lower.split('@');
    if (!local || !domain) return false;
    if (BLOCKED_LOCAL_PARTS.some((part) => local.includes(part))) return false;
    if (BLOCKED_EMAIL_FRAGMENTS.some((frag) => domain.includes(frag))) return false;
    if (CONSUMER_MAILBOX_DOMAINS.test(domain) && GENERIC_ROLE_LOCAL_PARTS.test(local)) return false;
    if (/^\d+[ap]m[-_]\d+[ap]m/.test(local)) return false;
    if (/--/.test(local)) return false;
    if (local.length > 64) return false;
    // Tag-split artifacts: the TLD label must not carry glued-on text
    const lastLabel = domain.split('.').pop()?.toLowerCase() ?? '';
    const longestTld = TLD_LIST.filter((t) => lastLabel.startsWith(t)).sort(
        (a, b) => b.length - a.length,
    )[0];
    if (longestTld && lastLabel.length > longestTld.length && /^[a-z]+$/.test(lastLabel.slice(longestTld.length))) {
        return false;
    }
    if (/\.(png|jpg|jpeg|webp|gif|svg|css|js)$/i.test(lower)) return false;
    if (/^\d+\.[a-z]{2,4}$/.test(domain)) return false;
    return true;
}

/** Extract every usable email from a page's HTML. */
export function extractEmailsFromHtml(html: string): string[] {
    const found = new Set<string>();

    for (const email of decryptCfEmails(html)) found.add(email);
    for (const email of extractJsonLdEmails(html)) found.add(email);

    // JS-embedded addresses (var email = '...', data-email="...")
    const jsVarRe = /(?:var|let|const|window\.|self\.)\s*[\w.]*\s*(?:=|:)\s*["']([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})["']/gi;
    for (const m of html.matchAll(jsVarRe)) {
        const email = normalizeEmailCandidate(m[1]);
        if (isUsableEmail(email)) found.add(email);
    }
    const dataAttrRe = /data-[a-z]*(?:email|mail|contact)[a-z]*=["']([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})["']/gi;
    for (const m of html.matchAll(dataAttrRe)) {
        const email = normalizeEmailCandidate(m[1]);
        if (isUsableEmail(email)) found.add(email);
    }

    // Scripts/styles carry junk — strip before scanning
    const noScripts = html
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ');
    const decoded = decodeHtmlEntities(noScripts);

    for (const match of decoded.matchAll(/href=["']mailto:([^"'?]+)/gi)) {
        const email = normalizeEmailCandidate(match[1]);
        if (isUsableEmail(email)) found.add(email);
    }
    for (const match of decoded.matchAll(OBFUSCATED_EMAIL_PATTERN)) {
        const email = normalizeEmailCandidate(`${match[1]}@${match[2]}.${match[3]}`);
        if (isUsableEmail(email)) found.add(email);
    }
    for (const match of decoded.matchAll(SPACED_EMAIL_PATTERN)) {
        const email = normalizeEmailCandidate(`${match[1]}@${match[2]}.${match[3]}`);
        if (isUsableEmail(email)) found.add(email);
    }
    for (const match of decoded.match(EMAIL_PATTERN) ?? []) {
        const email = normalizeEmailCandidate(match);
        if (isUsableEmail(email)) found.add(email);
    }

    // Tag-split addresses: info@<span>domain</span>.com
    const deTagged = decoded.replace(/<[^>]+>/g, '');
    if (deTagged !== decoded) {
        for (const match of deTagged.match(EMAIL_PATTERN) ?? []) {
            const email = normalizeEmailCandidate(match);
            if (isUsableEmail(email)) found.add(email);
        }
    }

    return [...found];
}

/** Pull social profile URLs from HTML — profile links only, de-junked. */
export function extractSocialLinks(html: string): string[] {
    const found = new Set<string>();
    const SOCIAL_RE =
        /https?:\/\/(?:www\.)?((?:facebook|fb)\.com|instagram\.com|linkedin\.com|twitter\.com|x\.com|youtube\.com|tiktok\.com|pinterest\.com|snapchat\.com|threads\.net|t\.me)\/[^\s"'<>)]+/gi;
    for (const m of html.matchAll(SOCIAL_RE)) {
        let url = m[0];
        url = url.replace(/[\\.,;:!?)]+$/, '');
        const lower = url.toLowerCase();
        if (/(share|sharer|intent|widgets|hashtag|settings|about|policies|help|login|signup|search|fbml|xmlns)/i.test(url)) continue;
        const pathOnly = url.replace(/^https?:\/\/[^/]*\//i, '');
        if (/^\/?\d{4}(\/|$)/.test(pathOnly)) continue;
        const path = url.replace(/^https?:\/\/(?:www\.)?/i, '');
        const segments = path.split('/').filter(Boolean);
        if (segments.length < 2) continue;
        if (segments.some((s) => /^\d{4,}$/.test(s))) continue;
        if (/facebook|fb\.com/.test(lower) && !/^[a-zA-Z0-9.]+$/.test(segments[1] ?? '')) continue;
        if (/youtube/.test(lower) && /^(watch|embed|shorts|live|playlist|results|@?featured)(\?|\/|$)/.test(pathOnly)) continue;
        const FB_CONTENT = /^(reviews|posts|photos|videos|events|groups|watch|stories|messages|story\.php|photo\.php|sharer|share)\/?$/;
        if (/facebook|fb\.com/.test(lower) && segments.slice(1).some((s) => FB_CONTENT.test(s))) continue;
        if (/linkedin/.test(lower) && !/^(in|company|school|showcase|groups)\/?$/.test(segments[1] ?? '')) continue;
        if (/^(twitter|x)\.com$/.test(lower) && (segments[1] ?? '') === 'hashtag') continue;
        if (/instagram\.com/.test(lower) && /^\/?(p|reel|reels|tv|stories)\//.test(pathOnly)) continue;
        if (/tiktok\.com/.test(lower) && !/\/@/.test(url)) continue;
        if (/threads\.net/.test(lower) && !/\/@/.test(url)) continue;
        if (/snapchat\.com/.test(lower) && !/\/add\//.test(url)) continue;
        if (url.length > 200) continue;
        found.add(url.split('?')[0].replace(/\/$/, ''));
    }
    return [...found].slice(0, 12);
}

/** Extract phone numbers from HTML (tel: links first, then visible text). */
export function extractPhonesFromHtml(html: string): string[] {
    const found = new Set<string>();

    for (const m of html.matchAll(/href=["']tel:([+\d\s().-]+)["']/gi)) {
        const raw = m[1].replace(/[\s().-]/g, '').trim();
        if (raw.length >= 7 && raw.length <= 15) {
            found.add(formatPhone(m[1].trim()));
        }
    }
    if (found.size > 0) return [...found].slice(0, 5);

    const visibleText = html
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/gi, ' ')
        .replace(/\s+/g, ' ');

    const usRe = /(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}/g;
    for (const m of visibleText.matchAll(usRe)) {
        const raw = m[0].trim();
        const digits = raw.replace(/\D/g, '');
        if (digits.length === 10 || (digits.length === 11 && digits.startsWith('1'))) {
            const hasSeparators = /[()\s.+-]/.test(raw);
            const isFormatted = /\(\d{3}\)|\d{3}[\s.-]\d{3}/.test(raw);
            if (hasSeparators || isFormatted) found.add(formatPhone(raw));
        }
    }

    return [...found].slice(0, 5);
}

function formatPhone(raw: string): string {
    const digits = raw.replace(/\D/g, '');
    if (digits.length === 10) {
        return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
    }
    if (digits.length === 11 && digits.startsWith('1')) {
        return `+1 (${digits.slice(1, 4)}) ${digits.slice(4, 7)}-${digits.slice(7)}`;
    }
    if (raw.startsWith('+')) return `+${digits}`;
    return raw;
}

export function extractContactsFromHtml(html: string): {
    emails: string[];
    socials: string[];
    phones: string[];
} {
    return {
        emails: extractEmailsFromHtml(html),
        socials: extractSocialLinks(html),
        phones: extractPhonesFromHtml(html),
    };
}

/** Normalize a website URL to an absolute http(s) URL, or null. */
export function normalizeWebsiteUrl(rawUrl: string | null | undefined): string | null {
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

/** Scored discovery of same-domain contact pages. */
export function extractCandidateUrls(html: string, baseUrl: string | null | undefined): string[] {
    if (!baseUrl) return [];
    let base: URL;
    try {
        base = new URL(baseUrl);
    } catch {
        return [];
    }

    const scored = new Map<string, { url: string; score: number }>();
    for (const m of html.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
        const href = (m[1] || '').trim();
        if (!href || href.startsWith('#') || href.startsWith('mailto:') || href.startsWith('tel:') || href.startsWith('javascript:')) {
            continue;
        }
        let url: URL;
        try {
            url = new URL(href, base);
        } catch {
            continue;
        }
        if (url.hostname !== base.hostname) continue;
        if (url.pathname === '/' || url.pathname === base.pathname) continue;

        const linkText = m[2] || '';
        const score = CONTACT_LINK_HIGH.test(url.pathname) || CONTACT_LINK_HIGH.test(linkText)
            ? 2
            : CONTACT_LINK_MED.test(url.pathname) || CONTACT_LINK_MED.test(linkText)
              ? 1
              : 0;
        if (score === 0) continue;

        url.hash = '';
        url.search = '';
        const key = url.toString().replace(/\/$/, '');
        const prev = scored.get(key);
        if (!prev || score > prev.score) {
            scored.set(key, { url: url.toString(), score });
        }
    }

    return [...scored.values()]
        .sort((a, b) => b.score - a.score)
        .slice(0, 8)
        .map((s) => s.url);
}

export async function mapWithConcurrency<T, R>(
    items: readonly T[],
    limit: number,
    fn: (item: T) => Promise<R>,
): Promise<R[]> {
    if (!items.length) return [];
    const results = new Array<R>(items.length);
    let nextIndex = 0;
    const workerCount = Math.max(1, Math.min(limit, items.length));
    async function worker(): Promise<void> {
        while (true) {
            const index = nextIndex;
            nextIndex += 1;
            if (index >= items.length) return;
            results[index] = await fn(items[index]);
        }
    }
    await Promise.all(Array.from({ length: workerCount }, () => worker()));
    return results;
}

export interface SiteFetch {
    (url: string): Promise<string | null>;
}

export interface CrawlOptions {
    maxCandidates?: number;
    concurrency?: number;
}

/**
 * Contact hunt on a firm's own website (emails + socials + phones), bounded
 * and fast. `fetch` must return page HTML (or null on failure).
 */
export async function crawlSiteForContacts(
    fetch: SiteFetch,
    website: string,
    opts: CrawlOptions = {},
): Promise<{ emails: string[]; socials: string[]; phones: string[] }> {
    const maxCandidates = Math.max(1, Math.min(opts.maxCandidates ?? 5, 12));
    const concurrency = Math.max(1, Math.min(opts.concurrency ?? 4, 6));

    const siteHtml = await fetch(website);
    if (!siteHtml) return { emails: [], socials: [], phones: [] };

    const home = extractContactsFromHtml(siteHtml);
    // Fast path: nav/footer details live on every page — one request can be enough
    if (home.emails.length > 0 && (home.socials.length > 0 || home.phones.length > 0)) {
        return home;
    }

    const candidates = extractCandidateUrls(siteHtml, website).slice(0, maxCandidates);
    const pages = await mapWithConcurrency(candidates, concurrency, async (url) => {
        try {
            return await fetch(url);
        } catch {
            return null;
        }
    });

    const emails = new Set<string>(home.emails);
    const socials = new Set<string>(home.socials);
    const phones = new Set<string>(home.phones);
    for (const h of pages) {
        if (!h) continue;
        const c = extractContactsFromHtml(h);
        for (const e of c.emails) emails.add(e);
        for (const s of c.socials) socials.add(s);
        for (const p of c.phones) phones.add(p);
    }
    return { emails: [...emails], socials: [...socials], phones: [...phones] };
}
