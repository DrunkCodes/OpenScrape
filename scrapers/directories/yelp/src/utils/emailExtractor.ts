import { gotScraping } from 'got-scraping';
import type { EmailSource } from '../types.js';

const EMAIL_REGEX = /[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/g;
const EMAIL_REGEX_QUOTED = /"[^"]+?"@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}/g;
const MAILTO_REGEX = /mailto:([^"'\s?]+)/gi;

const OBFUSCATED_EMAIL_PATTERNS = [
    /[a-zA-Z0-9._%+\-]+\s*[\[(]at[\])]\s*[a-zA-Z0-9.\-]+\s*[\[(]dot[\])]\s*[a-zA-Z]{2,}/gi,
    /[a-zA-Z0-9._%+\-]+\s*@\s*[a-zA-Z0-9.\-]+\s*\.\s*[a-zA-Z]{2,}/gi,
    /[a-zA-Z0-9._%+\-]+\s+at\s+[a-zA-Z0-9.\-]+\s+dot\s+[a-zA-Z]{2,}/gi,
    /[a-zA-Z0-9._%+\-]+\s*\(at\)\s*[a-zA-Z0-9.\-]+\s*\(dot\)\s*[a-zA-Z]{2,}/gi,
];

const CONTACT_PAGE_PATTERNS = [
    'contact',
    'about',
    'team',
    'support',
    'impressum',
    'imprint',
    'kontakt',
    'about-us',
    'our-team',
    'get-in-touch',
    'reach-us',
    'connect',
    'talk-to-us',
    'feedback',
    'customer-service',
];

const PRIORITY_LOCAL_PARTS = ['contact', 'info', 'hello', 'inquiry', 'enquiries', 'sales'];

const USER_AGENTS = [
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:121.0) Gecko/20100101 Firefox/121.0',
];

const DEFAULT_MAX_CONTACT_PAGES = 5;
const DEFAULT_TIMEOUT_SECONDS = 15;
const DEFAULT_MAX_RESPONSE_BYTES = 5 * 1024 * 1024;

export interface EmailExtractionResult {
    email: string | null;
    emailSource: EmailSource;
}

export interface EmailExtractorOptions {
    proxyUrl?: string;
    referer?: string;
    timeoutSeconds?: number;
    maxContactPages?: number;
    maxResponseBytes?: number;
    log?: (message: string) => void;
}

interface TaggedEmail {
    email: string;
    source: Exclude<EmailSource, null>;
}

function pickUserAgent(): string {
    return USER_AGENTS[Math.floor(Math.random() * USER_AGENTS.length)]!;
}

function buildFetchHeaders(referer?: string): Record<string, string> {
    const headers: Record<string, string> = {
        'User-Agent': pickUserAgent(),
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.5',
        Connection: 'keep-alive',
    };
    if (referer) headers.Referer = referer;
    return headers;
}

/** Deobfuscate common email obfuscation patterns (ported from Yelp-Lead-Gen). */
export function deobfuscateEmail(text: string): string {
    let result = text;
    result = result.replace(/[[(]\s*at\s*[\])]/gi, '@');
    result = result.replace(/\s+at\s+/gi, '@');
    result = result.replace(/\(at\)/gi, '@');
    result = result.replace(/[[(]\s*dot\s*[\])]/gi, '.');
    result = result.replace(/\s+dot\s+/gi, '.');
    result = result.replace(/\(dot\)/gi, '.');
    result = result.replace(/\s*@\s*/g, '@');
    result = result.replace(/\s*\.\s*/g, '.');
    return result;
}

function isValidEmail(email: string): boolean {
    return /^[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}$/.test(email);
}

function normalizeEmail(email: string): string {
    return email.toLowerCase().trim().replace(/^mailto:/i, '');
}

/** Extract email addresses from visible text, scripts, and mailto links. */
export function extractEmailsFromText(text: string): string[] {
    if (!text) return [];

    const found = new Set<string>();

    for (const match of text.matchAll(EMAIL_REGEX)) {
        if (match[0]) found.add(normalizeEmail(match[0]));
    }

    for (const match of text.matchAll(EMAIL_REGEX_QUOTED)) {
        if (match[0]) found.add(normalizeEmail(match[0].replace(/"/g, '')));
    }

    for (const pattern of OBFUSCATED_EMAIL_PATTERNS) {
        for (const match of text.matchAll(pattern)) {
            const deobfuscated = deobfuscateEmail(match[0]);
            if (isValidEmail(deobfuscated)) found.add(normalizeEmail(deobfuscated));
        }
    }

    for (const match of text.matchAll(MAILTO_REGEX)) {
        if (match[1]) found.add(normalizeEmail(match[1]));
    }

    return [...found].filter(isValidEmail);
}

/** Extract email from JSON-LD structured data blocks. */
export function extractEmailFromJsonLd(html: string): string | null {
    if (!html) return null;

    const jsonLdScripts = html.matchAll(
        /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi,
    );

    for (const match of jsonLdScripts) {
        const script = match[1]?.trim();
        if (!script) continue;

        try {
            const parsed: unknown = JSON.parse(script);
            const items = Array.isArray(parsed) ? parsed : [parsed];

            for (const item of items) {
                if (!item || typeof item !== 'object') continue;
                const record = item as Record<string, unknown>;

                const direct = record.email;
                if (typeof direct === 'string' && direct.includes('@')) {
                    return normalizeEmail(direct);
                }

                for (const prop of ['author', 'creator', 'publisher', 'provider', 'employee', 'founder']) {
                    const entity = record[prop];
                    if (entity && typeof entity === 'object') {
                        const nestedEmail = (entity as Record<string, unknown>).email;
                        if (typeof nestedEmail === 'string' && nestedEmail.includes('@')) {
                            return normalizeEmail(nestedEmail);
                        }
                    }
                }

                const contactPoint = record.contactPoint;
                if (contactPoint && typeof contactPoint === 'object') {
                    const cpEmail = (contactPoint as Record<string, unknown>).email;
                    if (typeof cpEmail === 'string' && cpEmail.includes('@')) {
                        return normalizeEmail(cpEmail);
                    }
                }

                if (Array.isArray(contactPoint)) {
                    for (const cp of contactPoint) {
                        if (cp && typeof cp === 'object') {
                            const cpEmail = (cp as Record<string, unknown>).email;
                            if (typeof cpEmail === 'string' && cpEmail.includes('@')) {
                                return normalizeEmail(cpEmail);
                            }
                        }
                    }
                }
            }
        } catch {
            continue;
        }
    }

    return null;
}

function extractMailtoEmails(html: string): string[] {
    const emails: string[] = [];
    for (const match of html.matchAll(MAILTO_REGEX)) {
        if (match[1]) emails.push(normalizeEmail(match[1]));
    }
    return emails.filter(isValidEmail);
}

function extractScriptEmails(html: string): string[] {
    const emails: string[] = [];
    for (const match of html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gi)) {
        emails.push(...extractEmailsFromText(match[1] ?? ''));
    }
    return emails;
}

/** Sort emails — contact@, info@, hello@ first, then other likely contact addresses. */
export function prioritizeEmails(emails: string[]): string[] {
    const priority: string[] = [];
    const likely: string[] = [];
    const other: string[] = [];

    for (const email of emails) {
        if (!email || !email.includes('@')) continue;
        const localPart = email.split('@')[0]!.toLowerCase();

        if (PRIORITY_LOCAL_PARTS.some((p) => localPart === p || localPart.startsWith(`${p}.`))) {
            priority.push(email);
        } else if (localPart.includes('.') && localPart.length > 5) {
            likely.push(email);
        } else {
            other.push(email);
        }
    }

    return [...priority, ...likely, ...other];
}

/** Static assets that never contain contact info — skip to save the page budget. */
const ASSET_EXTENSION_RE =
    /\.(?:css|m?js|json|xml|rss|jpe?g|png|gif|svg|webp|avif|ico|bmp|woff2?|ttf|otf|eot|pdf|mp4|webm|mov|mp3|wav|zip|gz|rar|dmg|exe)(?:$|[?#])/i;

/** Registrable-ish domain (last two labels, www stripped) for same-site checks. */
function rootDomain(hostname: string): string {
    return hostname.replace(/^www\./i, '').split('.').slice(-2).join('.');
}

/** Only follow same-domain HTML pages — no third-party assets/trackers (gtag, typekit, cdn, gmpg…). */
function isCrawlableContactUrl(absolute: string, baseUrl: string): boolean {
    try {
        const u = new URL(absolute);
        const base = new URL(baseUrl);
        if (!u.protocol.startsWith('http')) return false;
        if (rootDomain(u.hostname) !== rootDomain(base.hostname)) return false;
        if (ASSET_EXTENSION_RE.test(u.pathname)) return false;
        return true;
    } catch {
        return false;
    }
}

function discoverContactLinks(html: string, baseUrl: string): string[] {
    const links = new Set<string>();
    const patternStr = CONTACT_PAGE_PATTERNS.join('|');
    // Require quoted hrefs so we don't capture malformed/unquoted tokens.
    const contactRegex = new RegExp(
        `href=["']([^"'>]+)["'][^>]*>[\\s\\S]{0,120}?(${patternStr})`,
        'gi',
    );

    for (const match of html.matchAll(contactRegex)) {
        if (match[1]) links.add(match[1]);
    }

    for (const pattern of CONTACT_PAGE_PATTERNS) {
        const urlPattern = new RegExp(`href=["']([^"'>]*${pattern}[^"'>]*)["']`, 'gi');
        for (const match of html.matchAll(urlPattern)) {
            if (match[1]) links.add(match[1]);
        }
    }

    const resolved: string[] = [];
    for (const link of links) {
        try {
            const absolute = new URL(link, baseUrl).href;
            if (isCrawlableContactUrl(absolute, baseUrl)) resolved.push(absolute);
        } catch {
            continue;
        }
    }

    return [...new Set(resolved)];
}

function collectTaggedEmailsFromHtml(html: string): TaggedEmail[] {
    const tagged: TaggedEmail[] = [];
    const seen = new Set<string>();

    const add = (email: string, source: Exclude<EmailSource, null>) => {
        const normalized = normalizeEmail(email);
        if (!isValidEmail(normalized) || seen.has(normalized)) return;
        seen.add(normalized);
        tagged.push({ email: normalized, source });
    };

    const jsonLdEmail = extractEmailFromJsonLd(html);
    if (jsonLdEmail) add(jsonLdEmail, 'jsonld');

    for (const email of extractMailtoEmails(html)) add(email, 'mailto');

    for (const email of extractEmailsFromText(html)) add(email, 'website');
    for (const email of extractScriptEmails(html)) add(email, 'website');

    return tagged;
}

function pickBestEmail(tagged: TaggedEmail[]): EmailExtractionResult {
    if (!tagged.length) return { email: null, emailSource: null };

    const byEmail = new Map<string, TaggedEmail>();
    for (const item of tagged) {
        const existing = byEmail.get(item.email);
        if (!existing || sourceRank(item.source) < sourceRank(existing.source)) {
            byEmail.set(item.email, item);
        }
    }

    const prioritized = prioritizeEmails([...byEmail.keys()]);
    const best = prioritized[0];
    if (!best) return { email: null, emailSource: null };

    return {
        email: best,
        emailSource: byEmail.get(best)?.source ?? 'website',
    };
}

function sourceRank(source: Exclude<EmailSource, null>): number {
    if (source === 'jsonld') return 0;
    if (source === 'mailto') return 1;
    return 2;
}

function isHtmlContentType(contentType: string | null): boolean {
    if (!contentType) return true;
    const lower = contentType.toLowerCase();
    return lower.includes('text/html') || lower.includes('application/xhtml+xml');
}

async function fetchPageHtml(
    url: string,
    options: Required<Pick<EmailExtractorOptions, 'timeoutSeconds' | 'maxResponseBytes'>> &
        Pick<EmailExtractorOptions, 'proxyUrl' | 'referer'>,
): Promise<string | null> {
    const timeoutMs = options.timeoutSeconds * 1000;
    const headers = buildFetchHeaders(options.referer);

    try {
        const response = await gotScraping({
            url,
            method: 'GET',
            proxyUrl: options.proxyUrl,
            headers,
            throwHttpErrors: false,
            followRedirect: true,
            timeout: { request: timeoutMs },
            retry: { limit: 0 },
            responseType: 'text',
        });

        const contentType = (response.headers['content-type'] as string | undefined) ?? null;
        if (!isHtmlContentType(contentType)) return null;

        const body = typeof response.body === 'string' ? response.body : '';
        if (Buffer.byteLength(body, 'utf-8') > options.maxResponseBytes) return null;
        return body;
    } catch {
        return null;
    }
}

/**
 * Fetch homepage + contact/about pages (bounded) and extract the best contact email.
 * No LLM — JSON-LD, mailto, and regex/deobfuscation only.
 */
export async function extractEmailFromWebsite(
    url: string,
    options: EmailExtractorOptions = {},
): Promise<EmailExtractionResult> {
    if (!url) return { email: null, emailSource: null };

    let parsed: URL;
    try {
        parsed = new URL(url);
        if (!parsed.protocol.startsWith('http')) {
            return { email: null, emailSource: null };
        }
    } catch {
        return { email: null, emailSource: null };
    }

    const timeoutSeconds = options.timeoutSeconds ?? DEFAULT_TIMEOUT_SECONDS;
    const maxContactPages = Math.min(Math.max(options.maxContactPages ?? DEFAULT_MAX_CONTACT_PAGES, 1), 10);
    const maxResponseBytes = options.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
    const log = options.log;

    const fetchOpts = {
        timeoutSeconds,
        maxResponseBytes,
        proxyUrl: options.proxyUrl,
        referer: options.referer,
    };

    const visited = new Set<string>();
    const allTagged: TaggedEmail[] = [];
    let pagesFetched = 0;

    const fetchAndExtract = async (pageUrl: string): Promise<void> => {
        if (pagesFetched >= maxContactPages || visited.has(pageUrl)) return;
        visited.add(pageUrl);
        pagesFetched += 1;

        log?.(`Email crawl: fetching ${pageUrl} (${pagesFetched}/${maxContactPages})`);
        const html = await fetchPageHtml(pageUrl, fetchOpts);
        if (!html) return;

        allTagged.push(...collectTaggedEmailsFromHtml(html));

        const earlyHit = pickBestEmail(allTagged);
        if (
            earlyHit.email &&
            PRIORITY_LOCAL_PARTS.some((p) => earlyHit.email!.split('@')[0]!.toLowerCase().startsWith(p))
        ) {
            return;
        }

        if (pagesFetched >= maxContactPages) return;

        const contactLinks = discoverContactLinks(html, pageUrl);
        const remaining = maxContactPages - pagesFetched;

        for (const link of contactLinks.slice(0, remaining)) {
            if (pagesFetched >= maxContactPages) break;

            const early = pickBestEmail(allTagged);
            if (
                early.email &&
                PRIORITY_LOCAL_PARTS.some((p) => early.email!.split('@')[0]!.toLowerCase().startsWith(p))
            ) {
                return;
            }

            await fetchAndExtract(link);
        }
    };

    await fetchAndExtract(parsed.href);

    return pickBestEmail(allTagged);
}
