/**
 * emailHunt.ts — website contact discovery for lead enrichment.
 *
 * Obfuscation-aware extractor + scored nav-link discovery + bounded parallel
 * crawler, used when a practice's own website is visited for contact details.
 */

const EMAIL_PATTERN = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;

const BLOCKED_EMAIL_FRAGMENTS = [
    'example.com', 'domain.com', 'yourdomain.com',
    'sentry.io', 'wixpress.com', 'schema.org',
    'google.com', 'googleusercontent.com', 'gstatic.com',
    'facebook.com', 'instagram.com', 'twitter.com', 'youtube.com', 'linkedin.com',
    'yelp.com', 'findlaw.com', 'lawyers.com', 'martindale.com', 'avvo.com',
    'cloudflare.com', 'akamai.net', 'akamaized.net', 'amazonaws.com',
    'shopifycdn.com', 'shopifysvc.com', 'shopify.com', 'myshopify.com',
    'klaviyo.com', 'mailchimp.com', 'zendesk.com', 'intercom.io', 'freshdesk.com',
    'squarespace.com', 'wix.com', 'weebly.com', 'godaddy.com', 'sendgrid.net',
    'thomsonreuters.com',
];

const TLD_LIST = [
    'com', 'net', 'org', 'io', 'co', 'us', 'info', 'biz', 'me', 'tv', 'ca',
    'uk', 'de', 'fr', 'it', 'es', 'au', 'mx', 'br', 'in', 'dev', 'app',
    'cloud', 'ai', 'site', 'store', 'xyz', 'online', 'coop', 'community',
    'agency', 'studio', 'media', 'solutions', 'services', 'digital', 'design',
];

const BLOCKED_LOCAL_PARTS = [
    'noreply', 'no-reply', 'donotreply', 'mailer-daemon', 'postmaster',
    'user', 'username', 'youremail', 'email', 'name',
    'test', 'admin', 'abuse', 'privacy',
];

/**
 * Emails hidden behind obfuscation are common on small-business sites:
 *   info [at] domain [dot] com / info (at) domain (dot) com
 */
const OBFUSCATED_EMAIL_PATTERN =
    /([a-zA-Z0-9._%+-]+)\s*(?:\[at\]|\(at\)|\{at\}|<at>)\s*([a-zA-Z0-9.-]+)\s*(?:\[dot\]|\(dot\)|\{dot\}|<dot>)\s*([a-zA-Z]{2,})/g;

/** Space-obfuscated addresses: "sales @ acmelaw.com". */
const SPACED_EMAIL_PATTERN =
    /([a-zA-Z0-9._%+-]+)\s*@\s*([a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*)\s*\.\s*([a-zA-Z]{2,})/g;

/** Candidate pages that commonly hold contact details. */
const CONTACT_LINK_HIGH =
    /(?:contact|kontakt|impressum|reach|get-in-touch|enquir|contacto|customer-service|help-center|support-center)/i;
const CONTACT_LINK_MED =
    /(?:\babout\b|\bteam\b|who-we-are|locations?|stores?|branches?|find-us|hours|visit|directions|\bsupport\b|faq|frequently|help|legal|terms|privacy|policy|attorneys?|lawyers?|staff|bios?)/i;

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

/** Cloudflare email protection encodes the address as XOR'd hex. */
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

/** schema.org JSON-LD blocks often carry contactPoint.email. */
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

/** Emails assigned to JS variables or data attributes. */
function extractJsEmbeddedEmails(html: string): string[] {
    const out: string[] = [];
    const jsVarRe = /(?:var|let|const|window\.|self\.)\s*[\w.]*\s*(?:=|:)\s*["']([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})["']/gi;
    for (const m of html.matchAll(jsVarRe)) {
        const email = normalizeEmailCandidate(m[1]);
        if (isUsableEmail(email)) out.push(email);
    }
    const docWriteRe = /document\.write\(["'][^"']*mailto:([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/gi;
    for (const m of html.matchAll(docWriteRe)) {
        const email = normalizeEmailCandidate(m[1]);
        if (isUsableEmail(email)) out.push(email);
    }
    const dataAttrRe = /data-[a-z]*(?:email|mail|contact)[a-z]*=["']([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})["']/gi;
    for (const m of html.matchAll(dataAttrRe)) {
        const email = normalizeEmailCandidate(m[1]);
        if (isUsableEmail(email)) out.push(email);
    }
    return out;
}

function isUsableEmail(email: string): boolean {
    const lower = normalizeEmailCandidate(email);
    const [local, domain] = lower.split('@');
    if (!local || !domain) return false;
    if (BLOCKED_LOCAL_PARTS.some((part) => local.includes(part))) return false;
    if (BLOCKED_EMAIL_FRAGMENTS.some((frag) => domain.includes(frag))) return false;
    if (/^\d+[ap]m[-_]\d+[ap]m/.test(local)) return false;
    if (/--/.test(local)) return false;
    if (local.length > 64) return false;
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

/** Extract every usable email from a page's HTML, handling all common hiding tricks. */
export function extractEmailsFromHtml(html: string): string[] {
    const found = new Set<string>();

    for (const email of decryptCfEmails(html)) found.add(email);
    for (const email of extractJsonLdEmails(html)) found.add(email);
    for (const email of extractJsEmbeddedEmails(html)) found.add(email);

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

    // Tag-split addresses: info@<span>domain</span>.com — collapse tags and rescan
    const deTagged = decoded.replace(/<[^>]+>/g, '');
    if (deTagged !== decoded) {
        for (const match of deTagged.match(EMAIL_PATTERN) ?? []) {
            const email = normalizeEmailCandidate(match);
            if (isUsableEmail(email)) found.add(email);
        }
        for (const match of deTagged.matchAll(SPACED_EMAIL_PATTERN)) {
            const email = normalizeEmailCandidate(`${match[1]}@${match[2]}.${match[3]}`);
            if (isUsableEmail(email)) found.add(email);
        }
    }

    return [...found];
}

export function mergeEmails(...lists: Array<string[] | undefined>): string[] {
    const merged = new Set<string>();
    for (const list of lists) {
        for (const email of list ?? []) merged.add(email);
    }
    return [...merged];
}

/**
 * Pull social profile URLs from a page's HTML — the full platform set,
 * returning full absolute URLs, de-duplicated and de-junked.
 */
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
        if (/\/?(@?shopify)(\/|$)/i.test(pathOnly) && /instagram|tiktok|twitter|x\.com|youtube|facebook|linkedin/.test(lower)) continue;
        if (/tiktok\.com/.test(lower) && !/\/@/.test(url)) continue;
        if (/threads\.net/.test(lower) && !/\/@/.test(url)) continue;
        if (/snapchat\.com/.test(lower) && !/\/add\//.test(url)) continue;
        if (/t\.me/.test(lower) && !/^[a-zA-Z0-9_]+$/.test(segments[1] ?? '')) continue;
        if (url.length > 200) continue;
        found.add(url.split('?')[0].replace(/\/$/, ''));
    }
    return [...found].slice(0, 12);
}

/** Map profile URLs to a single handle per network for table columns. */
export function flattenSocials(urls: string[]): Record<string, string> {
    const result: Record<string, string> = {};
    for (const url of urls) {
        if (!url) continue;
        const lower = url.toLowerCase();
        if (/\/?(@?shopify)(\/|$)/i.test(lower) && /instagram|tiktok|twitter|x\.com|youtube|facebook/.test(lower)) continue;
        if (lower.includes('instagram.com') && !result.instagram) result.instagram = url;
        else if ((lower.includes('facebook.com') || lower.includes('fb.com')) && !result.facebook) result.facebook = url;
        else if (lower.includes('tiktok.com') && !result.tiktok) result.tiktok = url;
        else if ((lower.includes('twitter.com') || lower.includes('x.com')) && !result.twitter) result.twitter = url;
        else if (lower.includes('youtube.com') && !result.youtube) result.youtube = url;
        else if (lower.includes('linkedin.com') && !result.linkedin) result.linkedin = url;
        else if (lower.includes('pinterest.com') && !result.pinterest) result.pinterest = url;
    }
    return result;
}

/**
 * Extract emails AND social profile links from a page in one pass.
 */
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

/**
 * Extract phone numbers from HTML.
 * 1. tel: links — highest confidence
 * 2. Visible body text only (scripts/styles stripped) with guards against IDs.
 */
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
            if (hasSeparators || isFormatted) {
                found.add(formatPhone(raw));
            }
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

/**
 * Find same-domain pages that commonly hold contact details. Scores links by
 * how likely they are to carry an email (contact pages > about/team/attorneys),
 * which keeps the crawl bounded. Returns up to 8 absolute URLs.
 */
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
        // Only same-domain pages — never crawl external sites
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
    /**
     * Max candidate pages read beyond the homepage (default 4).
     * Kept at the parallel width so a visit completes in one cycle rather than
     * queueing extra pages behind the first batch.
     */
    maxCandidates?: number;
    /** Parallel reads for the candidate batch (default 4). */
    concurrency?: number;
    /** Pre-fetched homepage HTML — skips the homepage request. */
    homeHtml?: string | null;
}

/**
 * Contact hunt on a practice's own website (emails + socials), bounded and fast:
 *  1. Fetch the homepage — nav/footer contact details live on every page.
 *  2. If the homepage yields an email, stop.
 *  3. Otherwise discover same-domain contact/about/attorney pages and fetch
 *     up to `maxCandidates` of them IN PARALLEL.
 *
 * `fetch` must return the page HTML (or null on failure).
 */
export async function crawlSiteForContacts(
    fetch: SiteFetch,
    website: string,
    opts: CrawlOptions = {},
): Promise<{ emails: string[]; socials: string[]; phones: string[] }> {
    const maxCandidates = Math.max(1, Math.min(opts.maxCandidates ?? 4, 12));
    const concurrency = Math.max(1, Math.min(opts.concurrency ?? 4, 6));

    const siteHtml = opts.homeHtml ?? (await fetch(website));
    if (!siteHtml) return { emails: [], socials: [], phones: [] };

    const home = extractContactsFromHtml(siteHtml);
    // Fast path: footer/nav email AND socials on the homepage
    if (home.emails.length > 0 && home.socials.length > 0) {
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
