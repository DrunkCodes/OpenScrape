/**
 * Website discovery + verification for lead details (UK businesses).
 *
 * Pipeline: public suggestions → search results → domain guesses → verify the
 * brand and locality on the candidate homepage → read contact pages for emails,
 * numbers, and social profiles.
 *
 * The same homepage + contact-page reader is reused when a business's website is
 * already known (see `readWebsiteContacts`), so email discovery never re-runs the
 * heavier discovery pipeline.
 *
 * False-positive hardening:
 *  - industry tokens (plumbing, roofing…) are ignored for brand matching
 *  - directory/marketplace domains are rejected outright
 *  - a single weak brand token must be corroborated by the area before a site
 *    is accepted
 */
import { extractContactsFromHtml, mergeContacts, normalizeWebsiteUrl, type WebsiteContactResult } from './websiteContact.js';
import type { YellClient } from './yellClient.js';
import { sleep } from './concurrency.js';

/** Domains that must never be presented as a business's own site. */
const BLOCKED_DOMAINS = [
    'checkatrade.com', 'checkatrade.co.uk', 'trustatrader.com', 'ratedpeople.com',
    'mybuilder.com', 'bark.com', 'houzz.co.uk', 'houzz.com', 'yell.com',
    'thomsonlocal.com', 'freeindex.co.uk', 'cylex-uk.co.uk', '192.com',
    'facebook.com', 'instagram.com', 'twitter.com', 'x.com', 'linkedin.com',
    'youtube.com', 'tiktok.com', 'pinterest.com', 'reddit.com',
    'google.com', 'bing.com', 'duckduckgo.com', 'duck.com',
    'wikipedia.org', 'trustpilot.com', 'reviews.co.uk', 'yelp.com',
    'gov.uk', 'companieshouse.gov.uk', 'gassaferegister.co.uk',
    'googleusercontent.com', 'gstatic.com', 'cloudflare.com',
];

/** Tokens that describe the trade, not the brand — ignored in brand matching. */
const INDUSTRY_TOKENS = new Set([
    'plumbing', 'plumber', 'plumbers', 'heating', 'gas', 'boiler', 'boilers',
    'electrical', 'electrician', 'electricians', 'electrics', 'roofing', 'roof',
    'roofer', 'roofers', 'building', 'builders', 'builder', 'construction',
    'joinery', 'joiner', 'carpentry', 'carpenter', 'plastering', 'plasterer',
    'tiling', 'tiler', 'tilers', 'decorating', 'decorator', 'decorators',
    'painting', 'painter', 'painters', 'landscaping', 'landscaper', 'garden',
    'gardening', 'gardener', 'handyman', 'maintenance', 'property', 'home',
    'homes', 'house', 'services', 'service', 'solutions', 'contractors',
    'contractor', 'installations', 'installation', 'repairs', 'repair',
    'maintenance', 'the', 'and', 'of', 'ltd', 'limited', 'co', 'company',
    'group', 'uk', 'south', 'north', 'east', 'west', 'central', 'premier',
    'quality', 'complete', 'total', 'direct', 'local', 'your', 'my',
]);

/** Brand tokens too generic to trust without area corroboration. */
const WEAK_BRAND_TOKENS = new Set([
    'edge', 'top', 'best', 'prime', 'apex', 'summit', 'pinnacle', 'elite',
    'pro', 'plus', 'first', 'choice', 'precision', 'a1', 'one', 'all', 'star',
    'supreme', 'ace', 'crown', 'royal', 'and', 'the',
]);

export interface WebsiteDiscoveryResult extends WebsiteContactResult {
    website?: string;
    websiteDomain?: string;
    websiteConfidence?: 'high' | 'medium' | 'low';
    websiteScore?: number;
    candidatesTried?: number;
}

interface Candidate {
    url: string;
    domain: string;
    score: number;
    source: 'suggest' | 'search' | 'guess';
}

function domainOf(url: string): string {
    try {
        return new URL(url).hostname.replace(/^www\./i, '').toLowerCase();
    } catch {
        return '';
    }
}

function brandTokens(name: string): string[] {
    return String(name || '')
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((t) => t.length > 1 && !INDUSTRY_TOKENS.has(t));
}

function slugifyBrand(name: string): string {
    const tokens = brandTokens(name);
    return tokens.join('') || String(name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function isBlockedDomain(domain: string): boolean {
    return BLOCKED_DOMAINS.some((b) => domain === b || domain.endsWith(`.${b}`));
}

function scoreCandidate(url: string, business: { name: string; town?: string }): number {
    const domain = domainOf(url);
    if (!domain || isBlockedDomain(domain)) return -1;

    const brand = slugifyBrand(business.name);
    let score = 0;

    const base = domain.replace(/\.(co\.uk|org\.uk|com|net|org|uk|io|biz|info)$/i, '');
    if (brand && base.includes(brand)) score += 60;
    else {
        const tokens = brandTokens(business.name);
        const matched = tokens.filter((t) => base.includes(t)).length;
        if (tokens.length && matched === tokens.length) score += 50;
        else if (matched > 0) score += 18 * matched;
    }

    const townSlug = (business.town || '').toLowerCase().replace(/[^a-z]/g, '');
    if (townSlug && townSlug.length >= 4 && base.includes(townSlug)) score += 8;

    return score;
}

/** Public business-suggestion lookup (fast, no search engine). */
async function suggestDomains(
    client: YellClient,
    business: { name: string; town?: string },
): Promise<Candidate[]> {
    const brand = slugifyBrand(business.name);
    if (!brand || brand.length < 4) return [];
    const out: Candidate[] = [];
    try {
        const body = await client.fetchExternalHtml(
            `https://autocomplete.clearbit.com/v1/companies/suggest?name=${encodeURIComponent(brand)}`,
        );
        if (body) {
            const arr = JSON.parse(body) as Array<{ domain?: string }>;
            for (const item of Array.isArray(arr) ? arr.slice(0, 4) : []) {
                if (!item.domain) continue;
                const full = normalizeWebsiteUrl(`https://${item.domain}`);
                if (!full) continue;
                const score = scoreCandidate(full, business);
                if (score > 0) out.push({ url: full, domain: domainOf(full), score, source: 'suggest' });
            }
        }
    } catch {
        /* best-effort */
    }
    return out;
}

/** Search-result discovery (DuckDuckGo first, Bing fallback). */
async function searchDomains(
    client: YellClient,
    business: { name: string; town?: string; category?: string },
): Promise<Candidate[]> {
    const out: Candidate[] = [];
    const query = `"${business.name}" ${business.town || ''} ${business.category || ''} official site`.trim();

    const engines: Array<{ url: string; pattern: RegExp; wrap?: boolean }> = [
        {
            url: `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`,
            pattern: /<a[^>]*class="result__a"[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi,
            wrap: true,
        },
        {
            url: `https://www.bing.com/search?q=${encodeURIComponent(query)}&count=10`,
            pattern: /<h2><a[^>]*href="(https?:\/\/[^"]+)"[^>]*>/gi,
        },
    ];

    for (const engine of engines) {
        try {
            const html = await client.fetchExternalHtml(engine.url);
            if (!html) continue;

            const urls: string[] = [];
            let m: RegExpExecArray | null;
            while ((m = engine.pattern.exec(html)) !== null && urls.length < 8) {
                let raw = m[1];
                if (engine.wrap) {
                    try {
                        const u = new URL(raw, 'https://duckduckgo.com');
                        raw = u.searchParams.get('uddg') || raw;
                    } catch {
                        /* keep raw */
                    }
                }
                const full = normalizeWebsiteUrl(raw);
                if (full) urls.push(full);
            }

            for (const full of urls.slice(0, 5)) {
                const score = scoreCandidate(full, business);
                if (score > 0) out.push({ url: full, domain: domainOf(full), score, source: 'search' });
            }
            if (out.length) break;
        } catch {
            /* try the next engine */
        }
        await sleep(400);
    }
    return out;
}

/** Domain guesses as a last resort (UK-first). */
function guessDomains(business: { name: string; town?: string }): Candidate[] {
    const brand = slugifyBrand(business.name);
    if (!brand || brand.length < 4) return [];
    return ['.co.uk', '.com', '.uk']
        .map((tld) => `https://${brand}${tld}`)
        .map((url) => ({ url, domain: domainOf(url), score: scoreCandidate(url, business), source: 'guess' as const }))
        .filter((c) => c.score > 0);
}

/** Does the candidate homepage corroborate the business (brand + area)? */
function verifyHomepage(html: string, business: { name: string; town?: string }): { ok: boolean; score: number } {
    const sample = html.slice(0, 200_000);
    const lower = sample.toLowerCase();
    const tokens = brandTokens(business.name);
    let score = 0;

    let brandHits = 0;
    for (const t of tokens) {
        if (lower.includes(t)) brandHits += 1;
    }
    if (tokens.length) {
        if (brandHits === tokens.length) score += 40;
        else if (brandHits > 0) score += 15 * brandHits;
    }

    const town = (business.town || '').toLowerCase();
    if (town && town.length >= 4 && lower.includes(town)) score += 20;

    if (/tel:|mailto:|contact/i.test(lower)) score += 5;

    const weakBrand = tokens.length === 1 && WEAK_BRAND_TOKENS.has(tokens[0]);
    if (weakBrand) {
        const hasArea = (town && lower.includes(town)) || /\bengland\b|\bscotland\b|\bwales\b|\buk\b/i.test(lower);
        if (!hasArea) return { ok: false, score };
    }

    return { ok: score >= 30, score };
}

/**
 * Discover and verify the business's own website, then read its contact pages.
 * Returns empty fields rather than guesses when nothing can be verified.
 */
export async function discoverWebsiteAndContacts(
    client: YellClient,
    business: { name: string; town?: string; category?: string; phoneHint?: string; websiteHint?: string },
): Promise<WebsiteDiscoveryResult> {
    const empty: WebsiteDiscoveryResult = {
        emails: [],
        phones: [],
        socialMedia: { facebook: null, twitter: null, linkedin: null, instagram: null, youtube: null, tiktok: null, pinterest: null },
        candidatesTried: 0,
    };
    if (!business.name || business.name.length < 3) return empty;

    // A profile-provided website hint skips discovery entirely.
    if (business.websiteHint) {
        const found = await readWebsiteContacts(client, business.websiteHint);
        if (found) {
            return {
                emails: found.emails,
                phones: found.phones,
                socialMedia: found.socialMedia,
                website: found.website,
                websiteDomain: found.websiteDomain,
                websiteConfidence: 'high',
                websiteScore: 100,
                candidatesTried: 1,
            };
        }
    }

    const [suggested, searched] = await Promise.all([
        suggestDomains(client, business),
        searchDomains(client, business),
    ]);
    let candidates = [...suggested, ...searched];
    if (candidates.length < 2) candidates = [...candidates, ...guessDomains(business)];

    const byDomain = new Map<string, Candidate>();
    for (const c of candidates) {
        if (c.score < 0) continue;
        const prev = byDomain.get(c.domain);
        if (!prev || c.score > prev.score) byDomain.set(c.domain, c);
    }
    const ranked = [...byDomain.values()].sort((a, b) => b.score - a.score).slice(0, 4);

    const verified: Array<{ candidate: Candidate; html: string; verifyScore: number }> = [];
    const queue = [...ranked];
    await Promise.all(
        Array.from({ length: Math.min(3, queue.length) }, async () => {
            while (queue.length) {
                const candidate = queue.shift();
                if (!candidate) return;
                try {
                    const html = await client.fetchExternalHtml(candidate.url);
                    if (!html) return;
                    const v = verifyHomepage(html, business);
                    if (v.ok) verified.push({ candidate, html, verifyScore: v.score });
                } catch {
                    /* skip */
                }
            }
        }),
    );

    empty.candidatesTried = ranked.length;
    if (!verified.length) return empty;

    verified.sort((a, b) => b.candidate.score + b.verifyScore - (a.candidate.score + a.verifyScore));
    const best = verified[0];

    const homeContacts = extractContactsFromHtml(best.html);
    const extraPages = await readContactPages(client, best.candidate.url, best.html);
    const merged = mergeContacts(homeContacts, ...extraPages);

    const total = best.candidate.score + best.verifyScore;
    const confidence: 'high' | 'medium' | 'low' = total >= 90 ? 'high' : total >= 55 ? 'medium' : 'low';

    return {
        ...merged,
        website: best.candidate.url,
        websiteDomain: best.candidate.domain,
        websiteConfidence: confidence,
        websiteScore: total,
        candidatesTried: ranked.length,
    };
}

/**
 * Read a business's own website for contact details: the homepage first, then up
 * to two usual contact pages only when the homepage is still missing something
 * that was asked for. Best-effort — returns null when the site cannot be read.
 */
export async function readWebsiteContacts(
    client: YellClient,
    websiteUrl: string,
    need: ContactNeed = { emails: true, phones: true },
): Promise<(WebsiteContactResult & { website: string; websiteDomain: string }) | null> {
    const normalized = normalizeWebsiteUrl(websiteUrl);
    if (!normalized || isBlockedDomain(domainOf(normalized))) return null;

    const html = await client.fetchExternalHtml(normalized);
    if (!html) return null;

    const contacts = extractContactsFromHtml(html);
    const extraPages = await readContactPages(client, normalized, html, need);
    const merged = mergeContacts(contacts, ...extraPages);

    return { ...merged, website: normalized, websiteDomain: domainOf(normalized) };
}

/** Which contact details the reader is still looking for. */
export interface ContactNeed {
    emails: boolean;
    phones: boolean;
}

/**
 * Read up to two usual contact pages, stopping early when the homepage already
 * carries everything that was asked for.
 */
async function readContactPages(
    client: YellClient,
    websiteUrl: string,
    homeHtml: string,
    need: ContactNeed = { emails: true, phones: true },
): Promise<WebsiteContactResult[]> {
    const satisfied = (c: WebsiteContactResult): boolean =>
        (!need.emails || c.emails.length > 0) && (!need.phones || c.phones.length > 0);

    const home = extractContactsFromHtml(homeHtml);
    if (satisfied(home)) return [];

    const baseUrl = new URL(websiteUrl);
    const pathsToTry = ['/contact', '/contact-us', '/about', '/about-us'];

    const linkPattern = /href=["']([^"']+)["']/gi;
    let linkMatch: RegExpExecArray | null;
    while ((linkMatch = linkPattern.exec(homeHtml)) !== null) {
        const href = linkMatch[1];
        if (/contact|about/i.test(href)) {
            try {
                const linkUrl = new URL(href, baseUrl);
                if (linkUrl.hostname === baseUrl.hostname) pathsToTry.unshift(linkUrl.pathname);
            } catch {
                /* ignore */
            }
        }
    }

    const unique = [...new Set(pathsToTry)].slice(0, 2);
    const pages = await Promise.all(
        unique.map(async (path) => {
            try {
                const html = await client.fetchExternalHtml(`${baseUrl.origin}${path}`);
                return html ? extractContactsFromHtml(html) : null;
            } catch {
                return null;
            }
        }),
    );
    return pages.filter((p): p is WebsiteContactResult => p !== null);
}
