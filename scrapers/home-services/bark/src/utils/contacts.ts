/**
 * Contact extraction ported from the proven LeadzKit emailHunt engine:
 * obfuscation-aware email discovery, social profile extraction, phone
 * formatting, and a bounded same-domain contact-page crawler.
 */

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
    'psychologytoday.com',
    'healthprofs.com',
    'goodtherapy.org',
    'zocdoc.com',
    'vitals.com',
    'webmd.com',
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

const TLD_LIST = [
    'com', 'net', 'org', 'io', 'co', 'us', 'info', 'biz', 'me', 'tv', 'ca',
    'uk', 'de', 'fr', 'it', 'es', 'au', 'mx', 'br', 'in', 'dev', 'app',
    'cloud', 'ai', 'site', 'store', 'xyz', 'online', 'coop', 'community',
    'agency', 'studio', 'media', 'solutions', 'services', 'digital', 'design',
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

/** Bracketed obfuscation only — bare "at"/"dot" words are too risky. */
const OBFUSCATED_EMAIL_PATTERN =
    /([a-zA-Z0-9._%+-]+)\s*(?:\[at\]|\(at\)|\{at\}|<at>)\s*([a-zA-Z0-9.-]+)\s*(?:\[dot\]|\(dot\)|\{dot\}|<dot>)\s*([a-zA-Z]{2,})/g;

/** Space-obfuscated: "sales @ acmeplumbing.com". */
const SPACED_EMAIL_PATTERN =
    /([a-zA-Z0-9._%+-]+)\s*@\s*([a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*)\s*\.\s*([a-zA-Z]{2,})/g;

/** Candidate pages that commonly hold contact details. */
const CONTACT_LINK_HIGH =
    /(?:contact|kontakt|impressum|reach|get-in-touch|enquir|contacto|customer-service|help-center|support-center)/i;
const CONTACT_LINK_MED =
    /(?:\babout\b|\bteam\b|who-we-are|locations?|stores?|branches?|find-us|hours|visit|directions|\bsupport\b|faq|frequently|help)/i;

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

/** Cloudflare email protection: XOR'd hex in data-cfemail attributes. */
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

/** Emails hidden in JS variable assignments, document.write, and data attributes. */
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

export function isUsableEmail(email: string): boolean {
    const lower = normalizeEmailCandidate(email);
    const [local, domain] = lower.split('@');
    if (!local || !domain) return false;
    if (BLOCKED_LOCAL_PARTS.some((part) => local.includes(part))) return false;
    if (BLOCKED_EMAIL_FRAGMENTS.some((frag) => domain.includes(frag))) return false;
    // Design-tool / asset hosts that leak into scraped markup
    if (/(sketch|bohemiancoding|figma|canva|adobe)\.com$/.test(domain)) return false;
    if (/^\d+[ap]m[-_]\d+[ap]m/.test(local)) return false;
    if (/--/.test(local)) return false;
    if (local.length > 64) return false;
    if (local.includes('u002f')) return false;
    if (/^[0-9a-f]{20,}@/i.test(lower)) return false;
    // Tag-split artifacts: "info@acme.comhomeabout" — check the LAST label only.
    const lastLabel = domain.split('.').pop()?.toLowerCase() ?? '';
    const longestTld = TLD_LIST.filter((t) => lastLabel.startsWith(t)).sort(
        (a, b) => b.length - a.length,
    )[0];
    if (
        longestTld &&
        lastLabel.length > longestTld.length &&
        /^[a-z]+$/.test(lastLabel.slice(longestTld.length))
    ) {
        return false;
    }
    if (/\.(png|jpe?g|gif|svg|webp|css|js)$/i.test(lower)) return false;
    if (/^\d+\.[a-z]{2,4}$/.test(domain)) return false;
    return true;
}

/** Extract every usable email from a page's HTML, handling common hiding tricks. */
export function extractEmailsFromHtml(html: string): string[] {
    const found = new Set<string>();

    for (const email of decryptCfEmails(html)) found.add(email);
    for (const email of extractJsonLdEmails(html)) found.add(email);
    for (const email of extractJsEmbeddedEmails(html)) found.add(email);

    // Scripts/styles carry junk emails (analytics, CDNs) — strip before scanning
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

    // Tag-split addresses: info@<span>domain</span>.com — collapse and rescan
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

/**
 * Website-builder / theme / placeholder handles: these appear in template
 * footers and "site not found" pages, not in a professional's own profile.
 */
const PLACEHOLDER_SOCIAL_HANDLE =
    /(^|\/)(squarespace|sqsp|wix|wixstudio|wordpress|wordpressdotcom|godaddy|shopify|webflow|elementor|weebly|blogger|blogspot|jimdo|site123|strikingly|bigcommerce|magento|prestashop|themeforest|envato|mailchimp|hubspot|constantcontact|template|templates|placeholder|example|yourname|yourbusiness|yourdomain|dummy)(\/|$)/;

/** Social profile URLs from a page — full platform set, de-duplicated. */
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
        if (/t\.me/.test(lower) && !/^[a-zA-Z0-9_]+$/.test(segments[1] ?? '')) continue;
        if (url.length > 200) continue;
        if (PLACEHOLDER_SOCIAL_HANDLE.test(lower.replace(/^https?:\/\/(?:www\.)?/, ''))) continue;
        found.add(url.split('?')[0].replace(/\/$/, ''));
    }
    return [...found].slice(0, 12);
}

/** Map profile URLs to a single handle per network for flat columns. */
export function flattenSocials(urls: string[]): Record<string, string> {
    const result: Record<string, string> = {};
    for (const url of urls) {
        if (!url) continue;
        const lower = url.toLowerCase();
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

export function extractPhonesFromHtml(html: string): string[] {
    const found = new Set<string>();

    // Tier 1: tel: links (gold standard)
    for (const m of html.matchAll(/href=["']tel:([+\d\s().-]+)["']/gi)) {
        const raw = m[1].replace(/[\s().-]/g, '').trim();
        if (raw.length >= 7 && raw.length <= 15) {
            found.add(formatPhone(m[1].trim()));
        }
    }
    if (found.size > 0) return [...found].slice(0, 5);

    // Tier 2: visible body text only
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

/** Find same-domain pages that commonly hold contact details (scored, bounded). */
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
    fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
    if (!items.length) return [];
    const results = new Array<R>(items.length);
    let nextIndex = 0;
    const workerCount = Math.max(1, Math.min(limit, items.length));
    async function worker(): Promise<void> {
        while (true) {
            const i = nextIndex;
            nextIndex += 1;
            if (i >= items.length) return;
            results[i] = await fn(items[i], i);
        }
    }
    await Promise.all(Array.from({ length: workerCount }, () => worker()));
    return results;
}

export interface SiteFetch {
    (url: string): Promise<string | null>;
}

export interface CrawlOptions {
    /** Max candidate pages fetched beyond the homepage (default 4). */
    maxCandidates?: number;
    /** Parallel fetches for the candidate batch (default 2). */
    concurrency?: number;
    /** Pre-fetched homepage HTML — skips the homepage request. */
    homeHtml?: string | null;
}

/**
 * Bounded contact hunt for a professional's own website:
 *  1. Fetch the homepage — nav/footer details live on every page.
 *  2. If the homepage yields an email, stop.
 *  3. Otherwise fetch up to `maxCandidates` same-domain contact pages in parallel.
 */
export async function crawlSiteForContacts(
    fetch: SiteFetch,
    website: string,
    opts: CrawlOptions = {},
): Promise<{ emails: string[]; socials: string[]; phones: string[] }> {
    const maxCandidates = Math.max(1, Math.min(opts.maxCandidates ?? 4, 8));
    const concurrency = Math.max(1, Math.min(opts.concurrency ?? 2, 4));

    const siteHtml = opts.homeHtml ?? (await fetch(website));
    if (!siteHtml) return { emails: [], socials: [], phones: [] };

    const home = {
        emails: extractEmailsFromHtml(siteHtml),
        socials: extractSocialLinks(siteHtml),
        phones: extractPhonesFromHtml(siteHtml),
    };
    // Enough contact details on the homepage: skip the candidate pages entirely.
    // (Maps-style early exit — every skipped page is pure run-time saved.)
    if (home.emails.length > 0 && home.socials.length > 0) return home;
    if (home.emails.length > 0 && maxCandidates <= 2) return home;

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
        for (const e of extractEmailsFromHtml(h)) emails.add(e);
        for (const s of extractSocialLinks(h)) socials.add(s);
        for (const p of extractPhonesFromHtml(h)) phones.add(p);
    }
    return { emails: [...emails], socials: [...socials], phones: [...phones] };
}
