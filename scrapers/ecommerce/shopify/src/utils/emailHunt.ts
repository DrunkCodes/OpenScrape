/**
 * emailHunt.ts — shared website email discovery for LeadzKit scrapers.
 *
 * One implementation of the obfuscation-aware extractor + scored nav-link
 * discovery + bounded parallel crawler, used by every scraper that visits a
 * business's own website (Google Maps, OpenTable, Houzz, …). Pure and
 * dependency-free so any scraper can import it.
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
    'opentable.com',
    'houzz.com',
    'cloudflare.com',
    'akamai.net',
    'akamaized.net',
    'amazonaws.com',
    'shopifycdn.com',
    'shopifysvc.com',
    'shopify.com',
    'myshopify.com',
    'klaviyo.com',
    'mailchimp.com',
    'zendesk.com',
    'intercom.io',
    'freshdesk.com',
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
];

/**
 * Emails hidden behind obfuscation are common on small-business sites:
 *   info [at] domain [dot] com / info (at) domain (dot) com
 * Only bracketed forms are matched — bare "at"/"dot" words are too risky.
 */
const OBFUSCATED_EMAIL_PATTERN =
    /([a-zA-Z0-9._%+-]+)\s*(?:\[at\]|\(at\)|\{at\}|<at>)\s*([a-zA-Z0-9.-]+)\s*(?:\[dot\]|\(dot\)|\{dot\}|<dot>)\s*([a-zA-Z]{2,})/g;

/**
 * Space-obfuscated addresses: "sales @ acmeplumbing.com" or "info@ domain . com".
 * Safe because social/placeholder domains are blocklisted, so real mentions
 * (e.g. "@ facebook.com") never survive.
 */
const SPACED_EMAIL_PATTERN =
    /([a-zA-Z0-9._%+-]+)\s*@\s*([a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)*)\s*\.\s*([a-zA-Z]{2,})/g;

/**
 * Candidate pages that commonly hold contact details (matched on href or link
 * text). High-score pages are nearly always the email holder; medium-score
 * pages (about/team/locations) often carry them too, especially in nav menus.
 */
const CONTACT_LINK_HIGH =
    /(?:contact|kontakt|impressum|reach|get-in-touch|enquir|contacto|ayuda|customer-service|help-center|support-center)/i;
const CONTACT_LINK_MED =
    /(?:\babout\b|\bteam\b|who-we-are|locations?|stores?|branches?|find-us|hours|visit|directions|\bsupport\b|faq|frequently|help|legal|terms|privacy|policy|shipping|returns|refund)/i;

/** Decode the most common HTML entities used to obfuscate addresses. */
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

/**
 * Cloudflare email protection encodes the address as XOR'd hex in
 * `data-cfemail="..."` — decode it back to a real email.
 */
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

/**
 * Extract emails from JavaScript-embedded patterns:
 * - var/let/const email = 'user@domain.com'
 * - document.write('<a href="mailto:user@domain.com">')
 * - window.__email = 'user@domain.com'
 * These patterns are common on Shopify stores that use JS to hide emails.
 */
function extractJsEmbeddedEmails(html: string): string[] {
    const out: string[] = [];
    // Pattern: variable assignments with email-like strings
    const jsVarRe = /(?:var|let|const|window\.|self\.)\s*[\w.]*\s*(?:=|:)\s*["']([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})["']/gi;
    for (const m of html.matchAll(jsVarRe)) {
        const email = normalizeEmailCandidate(m[1]);
        if (isUsableEmail(email)) out.push(email);
    }
    // Pattern: document.write with mailto
    const docWriteRe = /document\.write\(["'][^"']*mailto:([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/gi;
    for (const m of html.matchAll(docWriteRe)) {
        const email = normalizeEmailCandidate(m[1]);
        if (isUsableEmail(email)) out.push(email);
    }
    // Pattern: data attributes with emails (e.g., data-email="...")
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
    // Reject time-range artifacts like "10am-5pmhello@domain.com"
    if (/^\d+[ap]m[-_]\d+[ap]m/.test(local)) return false;
    // Reject local parts with multiple consecutive hyphens (glued text)
    if (/--/.test(local)) return false;
    // Reject local parts longer than 64 chars (likely garbage)
    if (local.length > 64) return false;
    // Tag-split / adjacent-text artifacts: "info@acme.comhomeabout" means the
    // address was glued to a link label. Check the LAST label only (the
    // TLD-bearing one): if its longest TLD prefix is followed by more lowercase
    // letters, the address was glued to adjacent text. Real multi-label domains
    // (.co.uk, .com.au, comcast.com) have the TLD as its own label, so they pass.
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
    if (
        lower.endsWith('.png') ||
        lower.endsWith('.jpg') ||
        lower.endsWith('.jpeg') ||
        lower.endsWith('.webp') ||
        lower.endsWith('.svg') ||
        lower.endsWith('.css') ||
        lower.endsWith('.js')
    ) {
        return false;
    }
    // Reject domains that are just numbers + file extension (e.g., "11.css", "42.js")
    if (/^\d+\.[a-z]{2,4}$/.test(domain)) return false;
    // Reject local parts that look like CSS class names with numbers (e.g., "ecom-swiper")
    // Real emails rarely have purely hyphenated local parts starting with common prefixes
    if (/^[a-z]+-[a-z]+-[a-z]+/.test(local) && local.split('-').length >= 3) {
        // Only reject if domain also looks non-standard (short TLD, numbers in domain)
        if (/^\d/.test(domain) || domain.length < 6) return false;
    }
    return true;
}

/** Extract every usable email from a page's HTML, handling all common hiding tricks. */
export function extractEmailsFromHtml(html: string): string[] {
    const found = new Set<string>();

    // Cloudflare-protected addresses first (they hide the plain text)
    for (const email of decryptCfEmails(html)) found.add(email);

    // JSON-LD structured data (schema.org contactPoint)
    for (const email of extractJsonLdEmails(html)) found.add(email);

    // JavaScript-embedded emails (var email = '...', data-email="...")
    for (const email of extractJsEmbeddedEmails(html)) found.add(email);

    // Scripts/styles carry junk emails (analytics, CDNs) — strip before scanning
    const noScripts = html
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ');

    // Decode entities so &#64;/&#46;/&commat; addresses become matchable
    const decoded = decodeHtmlEntities(noScripts);

    for (const match of decoded.matchAll(/href=["']mailto:([^"'?]+)/gi)) {
        const email = normalizeEmailCandidate(match[1]);
        if (isUsableEmail(email)) found.add(email);
    }

    // Obfuscated forms: info [at] domain [dot] com
    for (const match of decoded.matchAll(OBFUSCATED_EMAIL_PATTERN)) {
        const email = normalizeEmailCandidate(`${match[1]}@${match[2]}.${match[3]}`);
        if (isUsableEmail(email)) found.add(email);
    }

    // Space-obfuscated: "sales @ acmeplumbing.com"
    for (const match of decoded.matchAll(SPACED_EMAIL_PATTERN)) {
        const email = normalizeEmailCandidate(`${match[1]}@${match[2]}.${match[3]}`);
        if (isUsableEmail(email)) found.add(email);
    }

    for (const match of decoded.match(EMAIL_PATTERN) ?? []) {
        const email = normalizeEmailCandidate(match);
        if (isUsableEmail(email)) found.add(email);
    }

    // Tag-split addresses: info@<span>domain</span>.com — collapse tags (no
    // separator, so the parts re-join) and rescan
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
 * Pull social profile URLs from a page's HTML — the full platform set
 * (facebook, instagram, linkedin, X/Twitter, youtube, tiktok, pinterest,
 * snapchat, threads, telegram), matching what business sites and Yelp's own
 * socialMediaLinks data link to. Returns full absolute URLs, de-duplicated
 * and de-junked.
 */
export function extractSocialLinks(html: string): string[] {
    const found = new Set<string>();
    const SOCIAL_RE =
        /https?:\/\/(?:www\.)?((?:facebook|fb)\.com|instagram\.com|linkedin\.com|twitter\.com|x\.com|youtube\.com|tiktok\.com|pinterest\.com|snapchat\.com|threads\.net|t\.me)\/[^\s"'<>)]+/gi;
    for (const m of html.matchAll(SOCIAL_RE)) {
        let url = m[0];
        // strip trailing punctuation / JSON-escape backslashes the regex kept
        url = url.replace(/[\\.,;:!?)]+$/, '');
        const lower = url.toLowerCase();
        // drop junk: share links, intents, settings, namespaces (fbml/2008), pure-number paths
        if (/(share|sharer|intent|widgets|hashtag|settings|about|policies|help|login|signup|search|fbml|xmlns)/i.test(url)) continue;
        const pathOnly = url.replace(/^https?:\/\/[^/]*\//i, '');
        if (/^\/?\d{4}(\/|$)/.test(pathOnly)) continue;
        // keep only actual profile handles: facebook.com/name, linkedin.com/in/name
        const path = url.replace(/^https?:\/\/(?:www\.)?/i, '');
        const segments = path.split('/').filter(Boolean);
        if (segments.length < 2) continue;
        if (segments.some((s) => /^\d{4,}$/.test(s))) continue;
        if (/facebook|fb\.com/.test(lower) && !/^[a-zA-Z0-9.]+$/.test(segments[1] ?? '')) continue;
        if (/youtube/.test(lower) && /^(watch|embed|shorts|live|playlist|results|@?featured)(\?|\/|$)/.test(pathOnly)) continue;
        // facebook content paths (reviews/posts/photos/…) are not the profile
        const FB_CONTENT = /^(reviews|posts|photos|videos|events|groups|watch|stories|messages|story\.php|photo\.php|sharer|share)\/?$/;
        if (/facebook|fb\.com/.test(lower) && segments.slice(1).some((s) => FB_CONTENT.test(s))) continue;
        if (/linkedin/.test(lower) && !/^(in|company|school|showcase|groups)\/?$/.test(segments[1] ?? '')) continue;
        if (/^(twitter|x)\.com$/.test(lower) && (segments[1] ?? '') === 'hashtag') continue;
        // profile links only — instagram posts/reels/stories are content, not the account
        if (/instagram\.com/.test(lower) && /^\/?(p|reel|reels|tv|stories)\//.test(pathOnly)) continue;
        // Theme-default Shopify Inc. socials are not the merchant's account
        if (/^\/?(@?shopify)(\/|$)/i.test(pathOnly) && /instagram|tiktok|twitter|x\.com|youtube|facebook|linkedin/.test(lower)) continue;
        // handle-first platforms: tiktok.com/@user, threads.net/@user, snapchat.com/add/user, t.me/user
        if (/tiktok\.com/.test(lower) && !/\/@/.test(url)) continue;
        if (/threads\.net/.test(lower) && !/\/@/.test(url)) continue;
        if (/snapchat\.com/.test(lower) && !/\/add\//.test(url)) continue;
        if (/t\.me/.test(lower) && !/^[a-zA-Z0-9_]+$/.test(segments[1] ?? '')) continue;
        if (url.length > 200) continue;
        // normalize: drop query + trailing slash so profiles dedupe cleanly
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
        if (/\/(@?shopify)(\/|$)/i.test(lower) && /instagram|tiktok|twitter|x\.com|youtube|facebook/.test(lower)) continue;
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
 *
 * Strategy:
 * 1. href="tel:..." links — highest confidence, always real phone numbers
 * 2. Visible body text only (scripts/styles stripped) — with extra guards to
 *    reject product IDs, variant IDs, and numeric JS values that match the
 *    phone pattern by coincidence.
 */
export function extractPhonesFromHtml(html: string): string[] {
    const found = new Set<string>();

    // ── Tier 1: tel: links (gold standard) ──
    for (const m of html.matchAll(/href=["']tel:([+\d\s().-]+)["']/gi)) {
        const raw = m[1].replace(/[\s().-]/g, '').trim();
        if (raw.length >= 7 && raw.length <= 15) {
            found.add(formatPhone(m[1].trim()));
        }
    }
    // Fast path: if we found tel: links we trust those exclusively —
    // text-based extraction on Shopify stores is extremely noisy (product IDs,
    // variant IDs, random numeric sequences in JS).
    if (found.size > 0) return [...found].slice(0, 5);

    // ── Tier 2: Visible body text only (no scripts/styles/JSON) ──
    const visibleText = html
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/gi, ' ')
        .replace(/\s+/g, ' ');

    // US/Canada: (555) 123-4567, +1 555 123 4567, 555-123-4567
    const usRe = /(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}/g;
    for (const m of visibleText.matchAll(usRe)) {
        const raw = m[0].trim();
        const digits = raw.replace(/\D/g, '');
        if (digits.length === 10 || (digits.length === 11 && digits.startsWith('1'))) {
            // Reject pure-digit strings that look like IDs: no separators means
            // it's likely a product/variant ID, not a human-written phone number.
            const hasSeparators = /[()\s.+-]/.test(raw);
            const isFormatted = /\(\d{3}\)|\d{3}[\s.-]\d{3}/.test(raw);
            if (hasSeparators || isFormatted) {
                found.add(formatPhone(raw));
            }
        }
    }

    // UK: +44 20 7946 0958, 020 7946 0958
    const ukRe = /\+44\s?\d{2,4}[\s.-]?\d{3,4}[\s.-]?\d{3,4}/g;
    for (const m of visibleText.matchAll(ukRe)) {
        const raw = m[0].trim();
        const digits = raw.replace(/\D/g, '');
        if (digits.length >= 10 && digits.length <= 14) found.add(formatPhone(raw));
    }

    // Australia: +61 2 1234 5678
    const auRe = /\+61\s?\d[\s.-]?\d{4}[\s.-]?\d{4}/g;
    for (const m of visibleText.matchAll(auRe)) {
        found.add(formatPhone(m[0].trim()));
    }

    // Generic international: +<2-3 digits> <7-12 digits>
    const intlRe = /\+[1-9]\d{1,3}[\s.-]?\d{4,12}/g;
    for (const m of visibleText.matchAll(intlRe)) {
        const raw = m[0].trim();
        const digits = raw.replace(/\D/g, '');
        if (digits.length >= 8 && digits.length <= 15) found.add(formatPhone(raw));
    }

    return [...found].slice(0, 5);
}

/** Format a raw phone string to a consistent display format. */
function formatPhone(raw: string): string {
    const digits = raw.replace(/\D/g, '');
    // US/Canada 10-digit
    if (digits.length === 10) {
        return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
    }
    // US/Canada 11-digit with country code
    if (digits.length === 11 && digits.startsWith('1')) {
        return `+1 (${digits.slice(1, 4)}) ${digits.slice(4, 7)}-${digits.slice(7)}`;
    }
    // International — just normalize separators
    if (raw.startsWith('+')) return `+${digits}`;
    return raw;
}

/**
 * Extract business description from meta tags, JSON-LD, and page content.
 */
export function extractDescriptionFromHtml(html: string): string | undefined {
    // 1. Meta description
    const metaMatch = html.match(/<meta[^>]*name=["']description["'][^>]*content=["']([^"']+)["']/i)
        || html.match(/<meta[^>]*content=["']([^"']+)["'][^>]*name=["']description["']/i);
    if (metaMatch?.[1] && metaMatch[1].length > 20) return metaMatch[1];

    // 2. OG description
    const ogMatch = html.match(/<meta[^>]*property=["']og:description["'][^>]*content=["']([^"']+)["']/i)
        || html.match(/<meta[^>]*content=["']([^"']+)["'][^>]*property=["']og:description["']/i);
    if (ogMatch?.[1] && ogMatch[1].length > 20) return ogMatch[1];

    // 3. JSON-LD description
    for (const m of html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
        try {
            const data = JSON.parse(m[1]);
            const desc = findJsonLdDescription(data);
            if (desc) return desc;
        } catch { /* ignore */ }
    }

    // 4. First substantial paragraph in body (after stripping scripts/styles)
    const bodyText = html
        .replace(/<script[\s\S]*?<\/script>/gi, ' ')
        .replace(/<style[\s\S]*?<\/style>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    const firstParagraph = bodyText.match(/\b([A-Z][^.]{40,300}\.)/);
    if (firstParagraph) return firstParagraph[1].trim();

    return undefined;
}

function findJsonLdDescription(node: unknown, depth = 0): string | null {
    if (!node || depth > 4) return null;
    if (Array.isArray(node)) {
        for (const item of node) {
            const r = findJsonLdDescription(item, depth + 1);
            if (r) return r;
        }
        return null;
    }
    if (typeof node !== 'object') return null;
    const rec = node as Record<string, unknown>;
    if (typeof rec.description === 'string' && rec.description.length > 20) return rec.description;
    for (const key of Object.keys(rec)) {
        const v = rec[key];
        if (v && typeof v === 'object') {
            const r = findJsonLdDescription(v, depth + 1);
            if (r) return r;
        }
    }
    return null;
}

/**
 * Extract business address from structured data and semantic HTML.
 *
 * Strategy (strict, no false positives):
 * 1. JSON-LD structured address (schema.org PostalAddress) — most reliable
 * 2. <address> HTML tag — semantic element for contact addresses
 * 3. No text-pattern matching — too risky (catches JS code containing
 *    the word "address")
 */
export function extractAddressFromHtml(html: string): string | undefined {
    // 1. JSON-LD structured address
    for (const m of html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
        try {
            const data = JSON.parse(m[1]);
            const addr = findJsonLdAddress(data);
            if (addr) return addr;
        } catch { /* ignore */ }
    }

    // 2. <address> semantic HTML tag
    const addressTagMatch = html.match(/<address[^>]*>([\s\S]*?)<\/address>/gi);
    if (addressTagMatch) {
        for (const tag of addressTagMatch) {
            const content = tag.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
            // Must contain at least a city/state or zip to be a real address
            if (/\d{5}/.test(content) || /[A-Z]{2}\s+\d{5}/.test(content)) {
                return content;
            }
        }
    }

    return undefined;
}

function findJsonLdAddress(node: unknown, depth = 0): string | null {
    if (!node || depth > 4) return null;
    if (Array.isArray(node)) {
        for (const item of node) {
            const r = findJsonLdAddress(item, depth + 1);
            if (r) return r;
        }
        return null;
    }
    if (typeof node !== 'object') return null;
    const rec = node as Record<string, unknown>;
    if (rec.address && typeof rec.address === 'object') {
        const a = rec.address as Record<string, unknown>;
        const street = typeof a.streetAddress === 'string' ? a.streetAddress : '';
        const city = typeof a.addressLocality === 'string' ? a.addressLocality : '';
        const region = typeof a.addressRegion === 'string' ? a.addressRegion : '';
        const zip = typeof a.postalCode === 'string' ? a.postalCode : '';
        const country = typeof a.addressCountry === 'string' ? a.addressCountry : '';
        const parts = [street, city, region, zip, country].filter(Boolean);
        if (parts.length >= 2) return parts.join(', ');
    }
    for (const key of Object.keys(rec)) {
        const v = rec[key];
        if (v && typeof v === 'object') {
            const r = findJsonLdAddress(v, depth + 1);
            if (r) return r;
        }
    }
    return null;
}

/**
 * Extract category/niche from HTML (meta tags, JSON-LD, navigation).
 */
export function extractCategoryFromHtml(html: string): string | undefined {
    // 1. JSON-LD category
    for (const m of html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
        try {
            const data = JSON.parse(m[1]);
            const cat = findJsonLdCategory(data);
            if (cat) return cat;
        } catch { /* ignore */ }
    }

    // 2. Meta product:category
    const metaCat = html.match(/<meta[^>]*property=["']product:category["'][^>]*content=["']([^"']+)["']/i);
    if (metaCat?.[1]) return metaCat[1];

    // 3. Open Graph type
    const ogType = html.match(/<meta[^>]*property=["']og:type["'][^>]*content=["']([^"']+)["']/i);
    if (ogType?.[1] && ogType[1] !== 'website' && ogType[1] !== 'article') return ogType[1];

    // 4. Breadcrumb last item (often the category)
    const breadcrumbRe = /<nav[^>]*breadcrumb[^>]*>[\s\S]*?<a[^>]*>([^<]+)<\/a>/gi;
    const breadcrumbs: string[] = [];
    let bcMatch;
    while ((bcMatch = breadcrumbRe.exec(html)) !== null) {
        breadcrumbs.push(bcMatch[1].trim());
    }
    if (breadcrumbs.length >= 2) return breadcrumbs[breadcrumbs.length - 2]; // Second-to-last is usually category

    return undefined;
}

function findJsonLdCategory(node: unknown, depth = 0): string | null {
    if (!node || depth > 4) return null;
    if (Array.isArray(node)) {
        for (const item of node) {
            const r = findJsonLdCategory(item, depth + 1);
            if (r) return r;
        }
        return null;
    }
    if (typeof node !== 'object') return null;
    const rec = node as Record<string, unknown>;
    if (typeof rec.category === 'string' && rec.category.length > 1) return rec.category;
    for (const key of Object.keys(rec)) {
        const v = rec[key];
        if (v && typeof v === 'object') {
            const r = findJsonLdCategory(v, depth + 1);
            if (r) return r;
        }
    }
    return null;
}

/**
 * Find same-domain pages that commonly hold contact details. Scores links by
 * how likely they are to carry an email (contact pages > about/team/locations),
 * which keeps the crawl bounded while prioritizing the pages that deliver.
 * Returns up to 5 absolute URLs, never the homepage itself.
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

    // Supplement with Shopify-specific paths that often hold contact info
    const shopifyPaths = [
        '/pages/contact-us',
        '/pages/contact',
        '/pages/about-us',
        '/pages/about',
        '/pages/faq',
        '/pages/shipping-policy',
        '/pages/privacy-policy',
        '/pages/terms-of-service',
        '/pages/our-story',
        '/pages/return-policy',
        '/pages/size-guide',
        '/policies/terms-of-service',
        '/policies/privacy-policy',
        '/policies/refund-policy',
        '/policies/shipping-policy',
    ];
    for (const path of shopifyPaths) {
        const key = `${base.origin}${path}`;
        if (!scored.has(key)) {
            scored.set(key, { url: key, score: 1 });
        }
    }

    return [...scored.values()]
        .sort((a, b) => b.score - a.score)
        .slice(0, 8)
        .map((s) => s.url);
}

export async function mapWithConcurrencyHunt<T, R>(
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
    /** Max candidate pages fetched beyond the homepage (default 5). */
    maxCandidates?: number;
    /** Parallel fetches for the candidate batch (default 4). */
    concurrency?: number;
    /** Pre-fetched homepage HTML — skips the homepage request (caller already has it). */
    homeHtml?: string | null;
}

/**
 * Master-of-the-website contact hunt (emails + socials), bounded and fast:
 *  1. Fetch the homepage — nav/footer contact details live on every page, so an
 *     email here is a one-request win.
 *  2. If the homepage yields an email, stop.
 *  3. Otherwise discover same-domain contact/about/team/location pages and fetch
 *     up to `maxCandidates` of them IN PARALLEL.
 *
 * `fetch` must return the page HTML (or null on failure) — each scraper passes
 * its own proxy-aware HTTP client.
 */
export async function crawlSiteForContacts(
    fetch: SiteFetch,
    website: string,
    opts: CrawlOptions = {},
): Promise<{ emails: string[]; socials: string[]; phones: string[] }> {
    const maxCandidates = Math.max(1, Math.min(opts.maxCandidates ?? 8, 12));
    const concurrency = Math.max(1, Math.min(opts.concurrency ?? 4, 6));

    const siteHtml = opts.homeHtml ?? (await fetch(website));
    if (!siteHtml) return { emails: [], socials: [], phones: [] };

    const home = extractContactsFromHtml(siteHtml);
    // Fast path: footer/nav email AND socials on the homepage — done in one request
    if (home.emails.length > 0 && home.socials.length > 0) {
        return home;
    }

    const candidates = extractCandidateUrls(siteHtml, website).slice(0, maxCandidates);
    const pages = await mapWithConcurrencyHunt(candidates, concurrency, async (url) => {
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

/** Back-compat: email-only crawl (existing callers). */
export async function crawlSiteForEmails(
    fetch: SiteFetch,
    website: string,
    opts: CrawlOptions = {},
): Promise<string[]> {
    return (await crawlSiteForContacts(fetch, website, opts)).emails;
}

/**
 * Crawl a site for enriched data: contacts, socials, description, category, address.
 * Used by scrapers that need deep extraction from business websites.
 */
export async function crawlSiteForEnrichment(
    fetch: SiteFetch,
    website: string,
    opts: CrawlOptions = {},
): Promise<{
    emails: string[];
    socials: string[];
    phones: string[];
    description?: string;
    category?: string;
    address?: string;
}> {
    const maxCandidates = Math.max(1, Math.min(opts.maxCandidates ?? 8, 12));
    const concurrency = Math.max(1, Math.min(opts.concurrency ?? 4, 6));

    const siteHtml = opts.homeHtml ?? (await fetch(website));
    if (!siteHtml) return { emails: [], socials: [], phones: [] };

    // Extract structured data from homepage
    const description = extractDescriptionFromHtml(siteHtml);
    const category = extractCategoryFromHtml(siteHtml);
    const address = extractAddressFromHtml(siteHtml);
    const home = extractContactsFromHtml(siteHtml);

    // If we have everything from the homepage, short-circuit
    if (home.emails.length > 0 && home.socials.length > 0 && description && address) {
        return { emails: home.emails, socials: home.socials, phones: home.phones, description, category, address };
    }

    const candidates = extractCandidateUrls(siteHtml, website).slice(0, maxCandidates);
    const pages = await mapWithConcurrencyHunt(candidates, concurrency, async (url) => {
        try {
            return await fetch(url);
        } catch {
            return null;
        }
    });

    const emails = new Set<string>(home.emails);
    const socials = new Set<string>(home.socials);
    const phones = new Set<string>(home.phones);
    let desc = description;
    let cat = category;
    let addr = address;

    for (const h of pages) {
        if (!h) continue;
        const c = extractContactsFromHtml(h);
        for (const e of c.emails) emails.add(e);
        for (const s of c.socials) socials.add(s);
        for (const p of c.phones) phones.add(p);
        if (!desc) desc = extractDescriptionFromHtml(h);
        if (!cat) cat = extractCategoryFromHtml(h);
        if (!addr) addr = extractAddressFromHtml(h);
    }

    return {
        emails: [...emails],
        socials: [...socials],
        phones: [...phones],
        description: desc,
        category: cat,
        address: addr,
    };
}
