/**
 * Lead-details enrichment — ported from the proven LeadzKit Healthgrades
 * pipeline (SERP discovery + bounded site-contact harvest).
 *
 * Healthgrades profiles usually list a phone and almost never a practice
 * website, email, or socials. Practice names rarely include the doctor's last
 * name, so we search the open web for the official practice site first and
 * then harvest verified contacts from the site itself.
 *
 * House rule: any failure inside here is swallowed and reported as a fixed
 * sentence — never a raw error (fetch libraries embed full URLs).
 */
import { gotScraping } from 'got-scraping';
import { CookieJar } from 'tough-cookie';
import { load } from 'cheerio';
import type { ProviderRecord } from '../types.js';
import { uniquePhones } from './parsers.js';

/** Resolves one connection URL per request — the platform's proxy on Apify,
 *  the local rotation in dev. */
export type GetProxyUrl = () => Promise<string | undefined>;

// ─────────────────────────────────────────────────────────────────────────────
// Directory blocklist — never accept a directory/aggregator as the practice site
// ─────────────────────────────────────────────────────────────────────────────

const DIRECTORY_HOST =
    /healthgrades\.com|psychologytoday\.com|zocdoc\.com|vitals\.com|webmd\.com|doximity\.com|findatopdoc\.com|ratemds\.com|sharecare\.com|tebra\.com|allbiz\.com|dandb\.com|usnews\.com|npidb\.com|md\.com|castleconnolly\.com|yellowpages\.com|bbb\.org|mapquest\.com|everydayhealth|healthline\.com|verywellhealth|medifind\.com|wellness\.com|superdoctors\.com|npiprofile\.com|optum\.com|linkedin\.com|facebook\.com|practo\.com|healthcare6\.com|docspot\.com|healthsoul\.com|npino\.com|npienumerator\.com|doctor\.com|healthprofs\.com|healthtap\.com|healthcentral\.com|medicalnewstoday|doctoralia|doctolib|health-faq|care\.com|justdial|cylex|manta\.com|hotfrog|opendi|bizapedia|trustpilot|sitejabber|birdeye|yext\.com|reputation\.com|webmdhealth|lybrate|medindia/i;

/** Domains that can never be a practice's own site: encyclopedias, social
 *  networks, aggregators, marketplaces. Their pages match almost any name,
 *  so a surname check alone is not enough to reject them. */
const NON_BUSINESS_HOST =
    /wikipedia\.org|wikimedia|wikidata|fandom\.com|reddit\.com|quora\.com|youtube\.com|tiktok\.com|instagram\.com|twitter\.com|x\.com|pinterest\.com|snapchat\.com|threads\.net|t\.me|youtube\.co|indeed\.com|glassdoor\.com|ziprecruiter\.com|linkedin\.net|apple\.com|google\.|bing\.com|duckduckgo\.com|yahoo\.com|microsoft\.com|amazon\.|facebook\.net|eventbrite\.com|meetup\.com|yelp\.com|tripadvisor\.com|doctors\.com\.do|discogs\.com|geni\.com|ancestry\.com|nameberry\.com|behindthename\.com/i;

function usableWebsite(url?: string | null): string | undefined {
    if (!url) return undefined;
    const s = String(url).trim();
    if (!s) return undefined;
    if (DIRECTORY_HOST.test(s)) return undefined;
    if (!/^https?:\/\//i.test(s)) return undefined;
    return s.split('#')[0];
}

function usableEmail(email?: string | null): string | undefined {
    if (!email || !/@/.test(email)) return undefined;
    const e = email.trim().toLowerCase();
    if (DIRECTORY_HOST.test(e)) return undefined;
    if (/wixpress|sentry\.|example\.com|cloudfront|amazonaws/i.test(e)) return undefined;
    if (/\.(png|jpe?g|gif|svg|webp|css|js|woff2?)$/i.test(e)) return undefined;
    if (/^(u00|accessibility|noreply|no-reply|webmaster|sentry)/i.test(e.split('@')[0] || '')) return undefined;
    if (e.split('@')[0]?.includes('u002f')) return undefined;
    if (/^[0-9a-f]{20,}@/i.test(e)) return undefined;
    return email.trim();
}

// ─────────────────────────────────────────────────────────────────────────────
// Name / location helpers (ported from the Healthgrades adapter)
// ─────────────────────────────────────────────────────────────────────────────

function cleanProviderName(full: string): string {
    return String(full || '')
        .replace(/^dr\.?\s+/i, '')
        .replace(/,?\s*(md|do|phd|dpm|dds|dmd|np|pa|facs|faad)\.?$/i, '')
        .replace(/\s+/g, ' ')
        .trim();
}

function splitName(full: string): { firstName?: string; lastName?: string } {
    const cleaned = cleanProviderName(full);
    const parts = cleaned.split(/\s+/).filter(Boolean);
    if (parts.length < 2) return { firstName: parts[0] };
    return { firstName: parts[0], lastName: parts[parts.length - 1] };
}

function specialtyNoun(raw?: string | null): string {
    const s = String(raw || '')
        .replace(/s$/i, '')
        .trim();
    if (!s) return 'physician';
    return s;
}

function parseLocation(raw?: string | null): { city?: string; state?: string } {
    const m = String(raw || '').match(/^([^,]+),\s*([A-Za-z]{2})\b/);
    if (m) return { city: m[1].trim(), state: m[2].toUpperCase() };
    return {};
}

// ─────────────────────────────────────────────────────────────────────────────
// HTTP (proxy-aware, session-rotated)
// ─────────────────────────────────────────────────────────────────────────────

async function fetchHtml(url: string, getProxyUrl?: GetProxyUrl): Promise<string> {
    return fetchWithDeadline(url, getProxyUrl, 10_000);
}

/**
 * Hard-deadline fetch: the deadline is enforced HERE (not by the HTTP client)
 * with a race, so a stalled connection through a gateway can never exceed
 * `deadlineMs`. The loser of the race resolves to '' — the run moves on; the
 * dangling request is discarded and dies with the process.
 */
async function fetchWithDeadline(
    url: string,
    getProxyUrl: GetProxyUrl | undefined,
    deadlineMs: number,
): Promise<string> {
    const request = (async (): Promise<string> => {
        try {
            const proxyUrl = getProxyUrl ? await getProxyUrl() : undefined;
            const res = await gotScraping({
                url,
                proxyUrl,
                cookieJar: new CookieJar(),
                timeout: { request: deadlineMs },
                retry: { limit: 0 },
                throwHttpErrors: false,
                useHeaderGenerator: true,
            });
            const text = String(res.body || '');
            return text.length > 500_000 ? text.slice(0, 500_000) : text;
        } catch {
            return '';
        }
    })();
    const deadline = new Promise<string>((resolve) => setTimeout(() => resolve(''), deadlineMs));
    return Promise.race([request, deadline]);
}

/** Per-request deadline for open-web search lookups. */
const SERP_TIMEOUT_MS = 6_000;
/** Whole-crawl cap per provider (homepage + up to 3 candidate pages). */
const CRAWL_DEADLINE_MS = 15_000;
/** Whole-discovery cap per provider (both engines, hard bound). */
const DISCOVERY_DEADLINE_MS = 14_000;

/** Global gate for open-web search lookups: a handful of concurrent queries
 *  with a small stagger keeps the engines responsive. Without it, a large
 *  parallel batch trips per-engine throttling and every lookup comes back
 *  empty — slower AND worse results. */
/** Fetch a search-results page (single bounded attempt — the engine fallback
 *  provides resilience; the request deadline bounds cost). */
async function fetchSerpHtml(url: string, getProxyUrl?: GetProxyUrl): Promise<string> {
    return fetchWithDeadline(url, getProxyUrl, SERP_TIMEOUT_MS);
}

// ─────────────────────────────────────────────────────────────────────────────
// SERP parsing (ported from the shared lead-enrichment engine)
// ─────────────────────────────────────────────────────────────────────────────

interface SerpHit {
    url: string;
    title: string;
    snippet: string;
}

/**
 * Brand tokens that mark a domain as a care provider. Generic words
 * ("health", "medical", "care", "center", "group") are deliberately absent:
 * directories are built from exactly those words, and a brand that carries no
 * service word is accepted through the provider's name instead.
 */
const PRACTICE_SIGNAL =
    /derm|skin|clinic|dental|dentist|orthodont|cosmetic|aesthetic|laser|surgery|surgical|medspa|med-spa|wellness|eye|vision|therapy|chiro|pediatric|cardio|ortho|neuro|uro|podiatr|psychiatr|psycholog|allerg|gastro|oncology|gynecolog|obgyn|fertility|dermatolog|medic|\bmd\b|\bdds\b|\bdpm\b/;

/** The registrable part of a host — the practice brand without subdomains. */
function registrableDomain(host: string): string {
    const parts = host.split('.');
    return parts.length > 2 ? parts.slice(-2).join('.') : host;
}

function unwrapDdgUrl(href: string): string {
    const absolute = href.startsWith('//') ? `https:${href}` : href;
    try {
        const u = new URL(absolute);
        if (u.hostname.endsWith('duckduckgo.com') && u.searchParams.has('uddg')) {
            const target = u.searchParams.get('uddg');
            if (target && /^https?:/i.test(target)) return target;
        }
        return absolute;
    } catch {
        return href;
    }
}

function unwrapBingUrl(href: string): string {
    try {
        const u = new URL(href);
        if (u.hostname.endsWith('bing.com') && u.pathname.startsWith('/ck/')) {
            let enc = u.searchParams.get('u') ?? '';
            if (enc.startsWith('a1')) enc = enc.slice(2);
            if (enc) {
                let b64 = enc.replace(/-/g, '+').replace(/_/g, '/');
                while (b64.length % 4 !== 0) b64 += '=';
                const decoded = Buffer.from(b64, 'base64').toString('utf8');
                if (/^https?:/i.test(decoded)) return decoded;
            }
        }
        return href;
    } catch {
        return href;
    }
}

function extractDomain(url: string): string | undefined {
    try {
        return new URL(url).hostname.replace(/^www\./, '');
    } catch {
        return undefined;
    }
}

export function parseDdgHtml(html: string): SerpHit[] {
    const $ = load(html);
    const out: SerpHit[] = [];
    $('.result, #links .result').each((_i, el) => {
        const a = $(el).find('a.result__a').first();
        const href = unwrapDdgUrl(a.attr('href') ?? '');
        const title = a.text().trim();
        const snippet = $(el).find('.result__snippet').text().trim();
        if (href && title) out.push({ url: href, title, snippet });
    });
    return out.slice(0, 12);
}

export function parseBingHtml(html: string): SerpHit[] {
    const $ = load(html);
    const out: SerpHit[] = [];
    $('li.b_algo').each((_i, el) => {
        const a = $(el).find('h2 a').first();
        const href = unwrapBingUrl(a.attr('href') ?? '');
        const title = a.text().trim();
        const snippet = $(el).find('.b_caption p').first().text().trim();
        if (href && title) out.push({ url: href, title, snippet });
    });
    return out.slice(0, 12);
}

/**
 * Find the practice website via open-web search. Doctor sites are usually a
 * practice brand (not lastname.com), so only a hit whose title/snippet carries
 * the last name is accepted. Both engines are queried in parallel and the
 * first acceptable hit wins (engine order breaks ties) — this halves
 * discovery latency versus asking one engine, then the other.
 */
export async function findPracticeWebsite(
    p: ProviderRecord,
    getProxyUrl?: GetProxyUrl,
): Promise<string | undefined> {
    if (usableWebsite(p.website)) return usableWebsite(p.website);
    const fullName = cleanProviderName(p.name || '');
    const { lastName } = splitName(fullName);
    const spec = specialtyNoun(p.specialty);
    const loc = parseLocation(p.location);
    const city = loc.city || p.location || '';
    if (!fullName || !city) return undefined;
    const last = (lastName || '').toLowerCase().replace(/[^a-z]/g, '');
    const q = `"${fullName}" ${spec} ${city} website`;

    // Bing answers fastest and most reliably in practice. The second engine
    // is only consulted when Bing comes back empty, keeping discovery bounded.
    const engines: Array<{ url: string; parse: (html: string) => SerpHit[] }> = [
        { url: `https://www.bing.com/search?q=${encodeURIComponent(q)}`, parse: parseBingHtml },
        { url: `https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}`, parse: parseDdgHtml },
    ];

    const escapedLast = last.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const lastWord = last.length >= 3 ? new RegExp(`\\b${escapedLast}\\b`, 'i') : null;

    const evaluate = (results: SerpHit[]): string | undefined => {
        for (const r of results) {
            const domain = r.url ? extractDomain(r.url) : undefined;
            if (!r.url || !domain || DIRECTORY_HOST.test(domain) || DIRECTORY_HOST.test(r.url)) continue;
            if (NON_BUSINESS_HOST.test(domain) || NON_BUSINESS_HOST.test(r.url)) continue;
            const blob = `${r.title} ${r.snippet}`.toLowerCase();
            const urlBlob = r.url.toLowerCase();

            // The provider's name must actually be on the page we would accept.
            // For short surnames (Kim, Lee, Wu) a plain substring test matches
            // unrelated pages ("kim" inside "kimchi"), so the match is
            // word-bounded — and below the practice check has to pass too.
            const nameHit = lastWord
                ? lastWord.test(blob) || lastWord.test(urlBlob)
                : blob.includes(fullName.toLowerCase());
            if (!nameHit) continue;

            // …and it must look like a practice site rather than any page that
            // merely mentions the name: either the practice brand carries the
            // name (schlamdermatology.com) or the page/domain reads medical.
            // The signal must come from the brand itself — search snippets for
            // directories are full of words like "clinic" and "care", so
            // testing the snippet would let aggregators through.
            const brand = registrableDomain(domain);
            const nameInBrand = last.length >= 4 && brand.includes(last);
            if (!nameInBrand && !PRACTICE_SIGNAL.test(brand)) continue;

            const site = usableWebsite(r.url.startsWith('http') ? new URL(r.url).origin : `https://${domain}`);
            if (site) return site;
        }
        return undefined;
    };

    // Primary engine first (fast, reliable). Fallback engine only when the
    // primary yields nothing — each attempt is hard-deadline-bounded.
    for (const engine of engines) {
        const html = await fetchSerpHtml(engine.url, getProxyUrl);
        const hit = evaluate(engine.parse(html));
        if (hit) return hit;
    }
    return undefined;
}

// ─────────────────────────────────────────────────────────────────────────────
// On-site contact extraction (ported from the shared email-hunt utility)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Email extraction.
 *
 * House rule for every pattern here: no unbounded repetition followed by a
 * required literal. A classic `[a-z]+@...` pattern is quadratic on long
 * unbroken token runs, and a single page carrying a big inline blob would
 * freeze the event loop (every timer, worker and push) for minutes. So the
 * work is bounded twice: the patterns cap every repetition length, and they
 * only ever run over short windows around an '@'.
 */
const EMAIL_CANDIDATE =
    /[a-zA-Z0-9._%+-]{1,64}\s{0,8}@\s{0,8}[a-zA-Z0-9-]{1,63}(?:\s{0,4}\.\s{0,4}[a-zA-Z0-9-]{1,63}){0,3}\s{0,4}\.\s{0,4}[a-zA-Z]{2,24}/g;

/** Characters scanned either side of an '@' — enough for any real address. */
const EMAIL_WINDOW_BEFORE = 96;
const EMAIL_WINDOW_AFTER = 160;
/** Safety valve for absurd pages that are nothing but '@' characters. */
const MAX_EMAIL_WINDOWS = 20_000;

/** `info [at] practice [dot] com` → `info @ practice . com` (linear pass). */
const AT_DOT_MARKER = /\[\s*(at|dot)\s*\]|\(\s*(at|dot)\s*\)|\{\s*(at|dot)\s*\}|<\s*(at|dot)\s*>/gi;

function normalizeAtDotMarkers(text: string): string {
    return text.replace(AT_DOT_MARKER, (_match, kind: string) =>
        kind.toLowerCase() === 'at' ? '@' : '.',
    );
}

/**
 * Collect email candidates from bounded windows around every '@' in `text`.
 * Cost is linear in the page size, regardless of what the page contains.
 */
function scanEmailWindows(text: string): string[] {
    const out: string[] = [];
    let at = text.indexOf('@');
    let windows = 0;
    while (at !== -1 && windows < MAX_EMAIL_WINDOWS) {
        const start = at - EMAIL_WINDOW_BEFORE < 0 ? 0 : at - EMAIL_WINDOW_BEFORE;
        const end = Math.min(text.length, at + EMAIL_WINDOW_AFTER);
        const window = text.slice(start, end);
        for (const m of window.matchAll(EMAIL_CANDIDATE)) {
            const candidate = m[0];
            if (/\s/.test(candidate)) {
                // A spaced-out address matches at every suffix of its local
                // part too ("john @ x.com" also yields "ohn @ x.com"), so keep
                // only the match that starts the token.
                const absoluteStart = start + (m.index ?? 0);
                const previous = absoluteStart > 0 ? text[absoluteStart - 1] : '';
                if (/[a-zA-Z0-9._%+-]/.test(previous)) continue;
            }
            out.push(candidate);
        }
        at = text.indexOf('@', at + 1);
        windows += 1;
    }
    return out;
}

/** Strip the whitespace an obfuscated or tag-split address may contain. */
function collapseEmail(raw: string): string {
    return raw.replace(/\s+/g, '');
}

const BLOCKED_EMAIL_FRAGMENTS = [
    'example.com', 'domain.com', 'yourdomain.com', 'sentry.io', 'wixpress.com',
    'schema.org', 'google.com', 'googleusercontent.com', 'gstatic.com',
    'facebook.com', 'instagram.com', 'twitter.com', 'youtube.com', 'linkedin.com',
    'healthgrades.com', 'zocdoc.com', 'vitals.com', 'webmd.com',
    'cloudflare.com', 'akamai.net', 'akamaized.net', 'amazonaws.com',
    'shopifycdn.com', 'myshopify.com', 'shopify.com', 'klaviyo.com',
    'mailchimp.com', 'zendesk.com', 'intercom.io', 'freshdesk.com',
];

const TLD_LIST = [
    'com', 'net', 'org', 'io', 'co', 'us', 'info', 'biz', 'me', 'tv', 'ca',
    'uk', 'de', 'fr', 'it', 'es', 'au', 'mx', 'br', 'in', 'dev', 'app',
    'cloud', 'ai', 'site', 'store', 'xyz', 'online', 'community', 'agency',
    'studio', 'media', 'solutions', 'services', 'digital', 'design',
];

const BLOCKED_LOCAL_PARTS = [
    'noreply', 'no-reply', 'donotreply', 'mailer-daemon', 'postmaster',
    'user', 'username', 'youremail', 'email', 'name',
];

const CONTACT_LINK_HIGH =
    /(?:contact|kontakt|impressum|reach|get-in-touch|enquir|contacto|ayuda|customer-service|help-center|support-center)/i;
const CONTACT_LINK_MED =
    /(?:\babout\b|\bteam\b|who-we-are|locations?|stores?|branches?|find-us|hours|visit|directions|\bsupport\b|faq|frequently|help|legal|terms|privacy|policy|shipping|returns|refund)/i;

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

/** Cloudflare email protection: XOR'd hex in data-cfemail. */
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
    let decoded = String(raw);
    try {
        decoded = decodeURIComponent(decoded);
    } catch {
        /* a stray '%' sequence must never break the harvest */
    }
    return decoded.trim().toLowerCase().replace(/^[\s%20]+/, '');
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
    const longestTld = TLD_LIST.filter((t) => lastLabel.startsWith(t)).sort((a, b) => b.length - a.length)[0];
    if (longestTld && lastLabel.length > longestTld.length && /^[a-z]+$/.test(lastLabel.slice(longestTld.length))) {
        return false;
    }
    if (/\.(png|jpe?g|webp|gif|svg|css|js|woff2?)$/i.test(lower)) return false;
    if (/^\d+\.[a-z]{2,4}$/.test(domain)) return false;
    if (/^[a-z]+-[a-z]+-[a-z]+/.test(local) && local.split('-').length >= 3) {
        if (/^\d/.test(domain) || domain.length < 6) return false;
    }
    return true;
}

/** Extract every usable email from a page's HTML, handling common obfuscation. */
export function extractEmailsFromHtml(html: string): string[] {
    const found = new Set<string>();

    for (const email of decryptCfEmails(html)) found.add(email);
    for (const email of extractJsonLdEmails(html)) found.add(email);

    // Two passes, both scanned only inside bounded windows around an '@': the
    // markup itself (addresses in attributes, inline scripts and [at]/[dot]
    // forms) and the de-tagged text (addresses split across tags).
    const decoded = normalizeAtDotMarkers(decodeHtmlEntities(html));
    const deTagged = decoded.replace(/<[^>]{0,4000}>/g, ' ');

    for (const candidate of [...scanEmailWindows(decoded), ...scanEmailWindows(deTagged)]) {
        const email = normalizeEmailCandidate(collapseEmail(candidate));
        if (isUsableEmail(email)) found.add(email);
    }

    return [...found];
}

/** Pull social profile URLs from a page's HTML — profile links only. */
export function extractSocialLinks(html: string): string[] {
    const found = new Set<string>();
    const SOCIAL_RE =
        /https?:\/\/(?:www\.)?((?:facebook|fb)\.com|instagram\.com|linkedin\.com|twitter\.com|x\.com|youtube\.com|tiktok\.com|pinterest\.com|threads\.net|t\.me)\/[^\s"'<>)]+/gi;
    for (const m of html.matchAll(SOCIAL_RE)) {
        let url = m[0].replace(/[\\.,;:!?)]+$/, '');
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
        if (/^\/?(@?shopify)(\/|$)/i.test(pathOnly) && /instagram|tiktok|twitter|x\.com|youtube|facebook|linkedin/.test(lower)) continue;
        if (/tiktok\.com/.test(lower) && !/\/@/.test(url)) continue;
        if (/threads\.net/.test(lower) && !/\/@/.test(url)) continue;
        if (/t\.me/.test(lower) && !/^[a-zA-Z0-9_]+$/.test(segments[1] ?? '')) continue;
        if (url.length > 200) continue;
        found.add(url.split('?')[0].replace(/\/$/, ''));
    }
    return [...found].slice(0, 12);
}

/** Mailboxes practices commonly use instead of their own domain. */
const FREE_MAIL_HOST = /(?:^|\.)(gmail\.com|googlemail\.com|outlook\.com|hotmail\.com|live\.com|msn\.com|yahoo\.com|aol\.com|icloud\.com|me\.com|protonmail\.com|proton\.me|comcast\.net|sbcglobal\.net|bellsouth\.net|verizon\.net|att\.net)$/i;

/**
 * An address harvested from a site only counts when it belongs to that
 * practice (or a personal mailbox it advertises). Contact addresses printed by
 * a directory page belong to the directory, not to the practice.
 */
export function isPracticeEmail(email: string, site: string): boolean {
    const at = email.lastIndexOf('@');
    if (at === -1) return false;
    const domain = email.slice(at + 1).toLowerCase();
    if (FREE_MAIL_HOST.test(domain)) return true;
    const siteHost = (extractDomain(site) || '').toLowerCase();
    if (!siteHost) return true;
    const brand = registrableDomain(siteHost);
    return domain === siteHost || domain === brand || domain.endsWith(`.${brand}`);
}

/** Map profile URLs to one handle per network. */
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

/** Extract phones from visible text — tel: links are the gold standard. */
export function extractPhonesFromHtml(html: string): string[] {
    const found = new Set<string>();

    for (const m of html.matchAll(/href=["']tel:([+\d\s().-]+)["']/gi)) {
        const raw = m[1].replace(/[\s().-]/g, '').trim();
        if (raw.length >= 7 && raw.length <= 15) found.add(formatPhone(m[1].trim()));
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

/** Anchors are read one bounded tag at a time (never "everything up to the
 *  closing tag"), so a malformed page cannot make this scan quadratic. */
const ANCHOR_TAG = /<a\b[^>]{0,4000}>/gi;
const HREF_ATTR = /href\s*=\s*["']([^"']{1,2048})["']/i;
/** Link text is only needed for scoring — a short window is plenty. */
const ANCHOR_TEXT_CHARS = 200;

/** Same-domain pages likely to carry contact details, best first. */
export function extractCandidateUrls(html: string, baseUrl: string | null | undefined): string[] {
    if (!baseUrl) return [];
    let base: URL;
    try {
        base = new URL(baseUrl);
    } catch {
        return [];
    }

    const scored = new Map<string, { url: string; score: number }>();
    for (const m of html.matchAll(ANCHOR_TAG)) {
        const tag = m[0];
        const offset = m.index ?? 0;
        const href = (HREF_ATTR.exec(tag)?.[1] || '').trim();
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

        const linkText = html
            .slice(offset + tag.length, offset + tag.length + ANCHOR_TEXT_CHARS)
            .replace(/<[^>]{0,4000}>/g, ' ');
        const score =
            CONTACT_LINK_HIGH.test(url.pathname) || CONTACT_LINK_HIGH.test(linkText)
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

async function mapWithConcurrency<T, R>(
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
    /** Pre-fetched homepage HTML — skips the homepage request. */
    homeHtml?: string | null;
}

/**
 * Bounded, fast on-site contact hunt:
 *  1. Fetch the homepage — nav/footer contact details live on every page.
 *  2. If the homepage yields an email, stop.
 *  3. Otherwise discover same-domain contact/about pages and fetch a few of
 *     them in parallel.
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

// ─────────────────────────────────────────────────────────────────────────────
// Provider-level orchestration
// ─────────────────────────────────────────────────────────────────────────────

async function mapPool<T, R>(items: T[], concurrency: number, fn: (item: T) => Promise<R>): Promise<R[]> {
    const results: R[] = [];
    let i = 0;
    async function worker() {
        while (i < items.length) {
            const idx = i++;
            results[idx] = await fn(items[idx]);
        }
    }
    const n = Math.max(1, Math.min(concurrency, items.length || 1));
    await Promise.all(Array.from({ length: n }, () => worker()));
    return results;
}

function socialsToUrls(socials?: Record<string, string> | string[]): string[] {
    if (!socials) return [];
    if (Array.isArray(socials)) return socials.filter(Boolean);
    return Object.values(socials).filter(Boolean);
}

/**
 * Enrich a batch of providers with lead details (website, email, socials).
 * Every provider comes back — those where nothing could be found are returned
 * unchanged, so output stays complete and predictable.
 */
export async function enrichProvidersWithLeadDetails(
    providers: ProviderRecord[],
    opts: {
        getProxyUrl?: GetProxyUrl;
        concurrency?: number;
        log?: (m: string) => void;
    } = {},
): Promise<ProviderRecord[]> {
    if (!providers.length) return providers;

    const concurrency = Math.max(1, Math.min(opts.concurrency ?? 4, 8));

    // Step 1: discover the practice website (bounded parallel open-web search)
    const withSites = await mapPool(providers, Math.min(concurrency, 4), async (p) => {
        if (usableWebsite(p.website)) return p;
        try {
            // Hard deadline on the whole discovery phase (parallel engines
            // internally — first acceptable hit wins).
            const site = await Promise.race([
                findPracticeWebsite(p, opts.getProxyUrl),
                new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), DISCOVERY_DEADLINE_MS)),
            ]);
            if (site) return { ...p, website: site };
        } catch {
            /* keep directory row */
        }
        return p;
    });

    // Step 2: harvest email/socials — ONE crawl per unique practice domain,
    // shared by every provider of the same practice (common for group
    // practices, halves crawl work whenever a domain repeats).
    const crawlCache = new Map<
        string,
        Promise<{ emails: string[]; socials: string[]; phones: string[] } | null>
    >();

    const crawlDomain = (site: string) => {
        const key = site.toLowerCase().replace(/^https?:\/\//, '').replace(/\/$/, '');
        if (!crawlCache.has(key)) {
            crawlCache.set(
                key,
                Promise.race([
                    crawlSiteForContacts(
                        async (url) => {
                            try {
                                return (await fetchHtml(url, opts.getProxyUrl)) || null;
                            } catch {
                                return null;
                            }
                        },
                        site,
                        { maxCandidates: 3, concurrency: 2 },
                    ),
                    new Promise<null>((resolve) => setTimeout(() => resolve(null), CRAWL_DEADLINE_MS)),
                ]).catch(() => null),
            );
        }
        return crawlCache.get(key)!;
    };

    return mapPool(withSites, concurrency, async (p) => {
        const site = usableWebsite(p.website);
        if (!site) return p;

        const res = await crawlDomain(site);
        if (!res) {
            // Crawl failed/timed out — the row keeps whatever it already has
            // (e.g. a discovered practice site) and is still exported.
            const out: ProviderRecord = { ...p };
            out.leadDetailsComplete =
                Boolean(usableWebsite(p.website) || p.email || (p.emails?.length ?? 0) || (p.socials?.length ?? 0)) || null;
            return out;
        }

        const emails = res.emails
            .map((e) => usableEmail(e))
            .filter((e): e is string => !!e && isPracticeEmail(e, site));
        const socials = [
            ...new Set([...res.socials].filter((u) => /^https?:\/\//i.test(u) && !DIRECTORY_HOST.test(u))),
        ];
        const sitePhones = res.phones;

        const out: ProviderRecord = { ...p };
        const allEmails = [...new Set([p.email, ...emails].filter((e): e is string => !!e))];
        if (allEmails.length) {
            out.email = p.email || allEmails[0];
            out.emails = allEmails;
        }
        if (socials.length) {
            out.socials = socials;
            const flat = flattenSocials(socialsToUrls(socials));
            if (flat.linkedin) out.linkedinUrl = flat.linkedin;
            if (flat.facebook) out.facebookUrl = flat.facebook;
            if (flat.instagram) out.instagramUrl = flat.instagram;
            if (flat.twitter) out.twitterUrl = flat.twitter;
        }
        const phones = uniquePhones(p.phone, [...(p.locations || []).map((l) => l.phone), ...sitePhones], 3);
        if (phones[0]) out.phone = phones[0];
        if (phones.length) out.phones = phones;
        out.leadDetailsComplete = Boolean(out.website || allEmails.length || socials.length);
        return out;
    });
}
