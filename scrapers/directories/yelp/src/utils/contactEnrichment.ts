import { gotScraping } from 'got-scraping';
import type { BusinessProfileCore, EmailSource, PartialBusinessProfile } from '../types.js';
import { extractEmailFromWebsite } from './emailExtractor.js';
import { buildBusinessProfileCore } from './profileNormalizer.js';

const DEFAULT_EMAIL_TIMEOUT_SECONDS = 15;
const DEFAULT_EMAIL_MAX_CONTACT_PAGES = 5;
const DEFAULT_DEREFERENCE_TIMEOUT_MS = 10_000;

export interface ContactEnrichmentOptions {
    includeEmailFromWebsite?: boolean;
    emailMaxContactPages?: number;
    emailTimeoutSeconds?: number;
    proxyUrl?: string;
    referer?: string;
    log?: (message: string) => void;
}

export interface DereferenceOptions {
    proxyUrl?: string;
    timeoutMs?: number;
    log?: (message: string) => void;
}

function isNonWebsiteScheme(url: string): boolean {
    const lower = url.trim().toLowerCase();
    return lower.startsWith('mailto:') || lower.startsWith('tel:') || lower.startsWith('javascript:');
}

/** Extract embedded `url=` from Yelp `/biz_redir` (works for relative paths). */
export function extractBizRedirTarget(raw: string): string | null {
    const trimmed = raw.trim();
    const qIndex = trimmed.indexOf('?');
    if (qIndex === -1) return null;
    const params = new URLSearchParams(trimmed.slice(qIndex + 1));
    const embedded = params.get('url');
    if (!embedded) return null;
    try {
        const decoded = decodeURIComponent(embedded);
        return decoded.startsWith('http') ? decoded : null;
    } catch {
        return null;
    }
}

export function resolveYelpRedirectHref(raw: string, baseUrl = 'https://www.yelp.com'): string {
    const trimmed = raw.trim();
    if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) return trimmed;
    if (trimmed.startsWith('/')) return new URL(trimmed, baseUrl).toString();
    return trimmed;
}

/**
 * Resolve a Yelp `/biz_redir` redirect to the external website URL.
 * Ported from Yelp-Lead-Gen `_dereference_yelp_redirect` — query-param parse first, then one HTTP follow.
 */
export async function dereferenceYelpRedirect(
    redirectUrl: string,
    options: DereferenceOptions & { baseUrl?: string } = {},
): Promise<string | null> {
    if (!redirectUrl?.trim()) return null;
    if (isNonWebsiteScheme(redirectUrl)) return null;

    const trimmed = redirectUrl.trim();
    const yelpBase = options.baseUrl ?? 'https://www.yelp.com';

    if (!trimmed.includes('/biz_redir')) {
        return trimmed.startsWith('http') ? trimmed : null;
    }

    const embedded = extractBizRedirTarget(trimmed);
    if (embedded) return embedded;

    const absoluteRedirect = resolveYelpRedirectHref(trimmed, yelpBase);

    try {
        const parsed = new URL(absoluteRedirect);
        const fromQuery = parsed.searchParams.get('url');
        if (fromQuery) {
            const decoded = decodeURIComponent(fromQuery);
            if (decoded.startsWith('http')) return decoded;
        }
    } catch {
        // fall through to HTTP follow
    }

    const timeoutMs = options.timeoutMs ?? DEFAULT_DEREFERENCE_TIMEOUT_MS;
    const log = options.log;

    try {
        const headers = {
            'User-Agent':
                'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            Accept: 'text/html,application/xhtml+xml,*/*;q=0.8',
        };

        const response = await gotScraping({
            url: absoluteRedirect,
            method: 'GET',
            proxyUrl: options.proxyUrl,
            headers,
            throwHttpErrors: false,
            followRedirect: true,
            timeout: { request: timeoutMs },
            retry: { limit: 1 },
        });

        const finalUrl = response.url;
        if (finalUrl && finalUrl.startsWith('http') && !finalUrl.includes('/biz_redir')) {
            return finalUrl;
        }
    } catch (error) {
        log?.(
            `Failed to dereference Yelp redirect: ${error instanceof Error ? error.message : String(error)}`,
        );
    }

    return null;
}

/**
 * Resolve `websiteFinal` from Yelp redirect and optionally crawl the business website for email.
 * Returns a normalized BusinessProfileCore with updated completeness score.
 */
export async function enrichContactProfile(
    profile: PartialBusinessProfile | BusinessProfileCore,
    options: ContactEnrichmentOptions = {},
): Promise<BusinessProfileCore> {
    const log = options.log;
    const website = profile.website?.trim() || null;

    let websiteFinal = profile.websiteFinal?.trim() || null;
    let email = profile.email?.trim() || null;
    let emailSource: EmailSource = profile.emailSource ?? null;

    if (website && !websiteFinal) {
        websiteFinal = await dereferenceYelpRedirect(website, {
            proxyUrl: options.proxyUrl,
            log,
        });
        if (websiteFinal) {
            log?.(`Resolved websiteFinal: ${websiteFinal}`);
        }
    }

    const crawlTarget = websiteFinal || (website && !website.includes('/biz_redir') ? website : null);

    if (options.includeEmailFromWebsite && crawlTarget && !email) {
        log?.(`Email enrichment enabled for ${crawlTarget}`);
        const result = await extractEmailFromWebsite(crawlTarget, {
            proxyUrl: options.proxyUrl,
            referer: profile.url || profile.yelpProfileUrl || undefined,
            timeoutSeconds: options.emailTimeoutSeconds ?? DEFAULT_EMAIL_TIMEOUT_SECONDS,
            maxContactPages: options.emailMaxContactPages ?? DEFAULT_EMAIL_MAX_CONTACT_PAGES,
            log,
        });

        if (result.email) {
            email = result.email;
            emailSource = result.emailSource;
            log?.(`Found email (${emailSource}): ${email}`);
        }
    }

    return buildBusinessProfileCore({
        ...profile,
        website,
        websiteFinal,
        email,
        emailSource,
    });
}
