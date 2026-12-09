/**
 * Website discovery + verification for lead details.
 *
 * Ported from the proven LeadzKit lead-enrichment engine, tuned for
 * home-service pros: public search suggestions → search engine results →
 * domain-slug guesses → verify brand + geography on the candidate homepage →
 * crawl /contact /about for emails/phones/socials.
 *
 * False-positive hardening (from LeadzKit NOTES.md):
 *  - industry tokens (roofing, plumbing…) are ignored for brand match
 *  - marketplace/aggregator domains are rejected
 *  - high-confidence only by default; medium when brand+geo partially match
 */
import { extractContactsFromHtml, mergeContacts, normalizeWebsiteUrl, type WebsiteContactResult } from './websiteContact.js';
import { CONTACT_TIMEOUT_MS, type AngiClient } from './angiClient.js';
import { sleep } from './concurrency.js';

// Marketplace/aggregator domains that must never be presented as the business's own site.
const BLOCKED_DOMAINS = [
    'angi.com', 'homeadvisor.com', 'angieslist.com',
    'facebook.com', 'instagram.com', 'twitter.com', 'x.com', 'linkedin.com',
    'yelp.com', 'bbb.org', 'porch.com', 'thumbtack.com', 'houzz.com',
    'nextdoor.com', 'buildzoom.com', 'bark.com', 'networx.com',
    'thebuildermarket.com', 'eriehome.com', 'modernize.com', 'housetech.com',
    'youtube.com', 'tiktok.com', 'pinterest.com', 'reddit.com',
    'google.com', 'bing.com', 'duckduckgo.com', 'duck.com',
    'wikipedia.org', 'yellowpages.com', 'mapquest.com', 'superpages.com',
    '_ALIGN.com', 'alignable.com', 'trustpilot.com', 'sitejabber.com',
];

/** Tokens that describe the trade, not the brand — ignored in brand matching. */
const INDUSTRY_TOKENS = new Set([
    'roofing', 'roof', 'roofer', 'roofers', 'plumbing', 'plumber', 'plumbers',
    'hvac', 'air', 'conditioning', 'heating', 'cooling', 'electrical',
    'electrician', 'electricians', 'painting', 'painter', 'painters',
    'contracting', 'contractor', 'contractors', 'construction', 'builders',
    'builder', 'remodeling', 'remodel', 'landscaping', 'landscaper',
    'services', 'service', 'home', 'homes', 'house', 'the', 'and', 'of',
    'llc', 'inc', 'co', 'company', 'ltd', 'group', 'pros', 'pro',
    'cleaning', 'flooring', 'fencing', 'siding', 'windows', 'concrete',
    'handyman', 'general', 'repair', 'repairs', 'leak', 'leaks',
]);

/**
 * Brand tokens too generic to trust on their own. A single-token brand must
 * be corroborated by geo evidence before a site is accepted (LeadzKit
 * false-positive hardening).
 */
const WEAK_BRAND_TOKENS = new Set([
    'edge', 'top', 'best', 'prime', 'apex', 'summit', 'pinnacle', 'elite',
    'pro', 'plus', 'first', 'choice', 'quality', 'precision', 'a1', 'one',
    'all', 'star', 'supreme', 'ace', 'crown', 'royal',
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

function scoreCandidate(url: string, pro: { name: string; city?: string; state?: string }): number {
    const domain = domainOf(url);
    if (!domain || isBlockedDomain(domain)) return -1;

    const brand = slugifyBrand(pro.name);
    const brandCompact = brand.replace(/\s+/g, '');
    let score = 0;

    const base = domain.replace(/\.(com|net|org|us|co|io|biz|info|contractors|construction|build|repair)$/i, '');
    if (brandCompact && base.includes(brandCompact)) score += 60;
    else {
        const tokens = brandTokens(pro.name);
        const matched = tokens.filter((t) => base.includes(t)).length;
        if (tokens.length && matched === tokens.length) score += 50;
        else if (matched > 0) score += 18 * matched;
    }

    const citySlug = (pro.city || '').toLowerCase().replace(/[^a-z]/g, '');
    if (citySlug && base.includes(citySlug) && citySlug.length >= 4) score += 8;

    return score;
}

/** Public domain suggestions (fast, no search engine). */
async function suggestDomains(
    client: AngiClient,
    pro: { name: string; city?: string; state?: string },
): Promise<Candidate[]> {
    const brand = slugifyBrand(pro.name);
    if (!brand || brand.length < 4) return [];
    const out: Candidate[] = [];
    try {
        const url = `https://autocomplete.clearbit.com/v1/companies/suggest?name=${encodeURIComponent(brand)}`;
        const body = await client.fetchSiteHtml(url);
        if (body) {
            const arr = JSON.parse(body) as Array<{ name?: string; domain?: string }>;
            for (const item of Array.isArray(arr) ? arr.slice(0, 4) : []) {
                if (!item.domain) continue;
                const full = normalizeWebsiteUrl(`https://${item.domain}`);
                if (!full) continue;
                const score = scoreCandidate(full, pro);
                if (score > 0) out.push({ url: full, domain: domainOf(full), score, source: 'suggest' });
            }
        }
    } catch {
        /* best-effort */
    }
    return out;
}

/** Search-engine result discovery (DDG first, Bing fallback). */
async function searchDomains(
    client: AngiClient,
    pro: { name: string; city?: string; state?: string; category?: string },
): Promise<Candidate[]> {
    const out: Candidate[] = [];
    const where = [pro.city, pro.state].filter(Boolean).join(', ');
    const query = `"${pro.name}" ${where} ${pro.category || ''} official site`.trim();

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
            const html = await client.fetchSiteHtml(engine.url);
            if (!html) continue;

            const urls: string[] = [];
            let m: RegExpExecArray | null;
            while ((m = engine.pattern.exec(html)) !== null && urls.length < 8) {
                let raw = m[1];
                if (engine.wrap) {
                    try {
                        const u = new URL(raw, 'https://duckduckgo.com');
                        raw = u.searchParams.get('uddg') || raw;
                    } catch { /* keep raw */ }
                }
                const full = normalizeWebsiteUrl(raw);
                if (full) urls.push(full);
            }

            for (const full of urls.slice(0, 5)) {
                const score = scoreCandidate(full, pro);
                if (score > 0) out.push({ url: full, domain: domainOf(full), score, source: 'search' });
            }
            if (out.length) break;
        } catch {
            /* try next engine */
        }
        await sleep(400);
    }
    return out;
}

/** Slug-based domain guesses (last resort). */
function guessDomains(pro: { name: string; city?: string; state?: string }): Candidate[] {
    const brand = slugifyBrand(pro.name);
    if (!brand || brand.length < 4) return [];
    const tlds = ['.com', '.net', '.us'];
    return tlds
        .map((tld) => `https://${brand}${tld}`)
        .map((url) => ({ url, domain: domainOf(url), score: scoreCandidate(url, pro), source: 'guess' as const }))
        .filter((c) => c.score > 0);
}

/** Does the homepage corroborate the business (brand + geo evidence)? */
function verifyHomepage(html: string, pro: { name: string; city?: string; state?: string }): { ok: boolean; score: number } {
    const lower = html.slice(0, 200_000).toLowerCase();
    const tokens = brandTokens(pro.name);
    let score = 0;

    let brandHits = 0;
    for (const t of tokens) {
        if (lower.includes(t)) brandHits += 1;
    }
    if (tokens.length) {
        if (brandHits === tokens.length) score += 40;
        else if (brandHits > 0) score += 15 * brandHits;
    }

    const city = (pro.city || '').toLowerCase();
    if (city && city.length >= 4 && lower.includes(city)) score += 20;
    const state = (pro.state || '').toLowerCase();
    if (state && lower.includes(state)) score += 5;

    // Contact evidence adds confidence
    if (/tel:|mailto:|contact/i.test(lower)) score += 5;

    // A single-token brand is only trustworthy with geo corroboration.
    const weakBrand = tokens.length === 1 && WEAK_BRAND_TOKENS.has(tokens[0]);
    if (weakBrand) {
        const hasGeo = (city && lower.includes(city)) || (state && new RegExp(`\\b${state}\\b`, 'i').test(html.slice(0, 200_000)));
        if (!hasGeo) return { ok: false, score };
    }

    return { ok: score >= 30, score };
}

/**
 * Discover + verify the business's own website, then extract contacts.
 * Returns null fields when nothing verified — never guesses.
 */
export async function discoverWebsiteAndContacts(
    client: AngiClient,
    pro: { name: string; city?: string; state?: string; category?: string; phoneHint?: string; websiteHint?: string },
): Promise<WebsiteDiscoveryResult> {
    const empty: WebsiteDiscoveryResult = {
        emails: [], phones: [],
        socialMedia: { facebook: null, twitter: null, linkedin: null, instagram: null, youtube: null, tiktok: null, pinterest: null },
        candidatesTried: 0,
    };
    if (!pro.name || pro.name.length < 3) return empty;

    // A directory-listed website hint skips discovery entirely.
    if (pro.websiteHint) {
        const normalized = normalizeWebsiteUrl(pro.websiteHint);
        if (normalized && !isBlockedDomain(domainOf(normalized))) {
            const html = await client.fetchSiteHtml(normalized);
            if (html) {
                const contacts = extractContactsFromHtml(html);
                const contactPages = await crawlContactPages(client, normalized, html);
                const merged = mergeContacts(contacts, ...contactPages);
                return {
                    ...merged,
                    website: normalized,
                    websiteDomain: domainOf(normalized),
                    websiteConfidence: 'high',
                    websiteScore: 100,
                    candidatesTried: 1,
                };
            }
        }
    }

    // 1) Suggest + search in parallel; add slug guesses if thin
    const [suggested, searched] = await Promise.all([
        suggestDomains(client, pro),
        searchDomains(client, pro),
    ]);
    let candidates = [...suggested, ...searched];
    if (candidates.length < 2) candidates = [...candidates, ...guessDomains(pro)];

    // Dedupe by domain, keep best score, max 4 (LeadzKit fast-v2 behavior)
    const byDomain = new Map<string, Candidate>();
    for (const c of candidates) {
        if (c.score < 0) continue;
        const prev = byDomain.get(c.domain);
        if (!prev || c.score > prev.score) byDomain.set(c.domain, c);
    }
    const ranked = [...byDomain.values()].sort((a, b) => b.score - a.score).slice(0, 4);

    // 2) Verify candidates (parallel, up to 3 at a time)
    const verified: Array<{ candidate: Candidate; html: string; verifyScore: number }> = [];
    const queue = [...ranked];
    await Promise.all(
        Array.from({ length: Math.min(3, queue.length) }, async () => {
            while (queue.length) {
                const candidate = queue.shift();
                if (!candidate) return;
                try {
                    const html = await client.fetchSiteHtml(candidate.url);
                    if (!html) return;
                    const v = verifyHomepage(html, pro);
                    if (v.ok) verified.push({ candidate, html, verifyScore: v.score });
                } catch {
                    /* skip */
                }
            }
        }),
    );

    empty.candidatesTried = ranked.length;
    if (!verified.length) return empty;

    verified.sort((a, b) => (b.candidate.score + b.verifyScore) - (a.candidate.score + a.verifyScore));
    const best = verified[0];

    // 3) Crawl contact pages for emails/phones/socials
    const homepageContacts = extractContactsFromHtml(best.html);
    const contactPages = await crawlContactPages(client, best.candidate.url, best.html);
    const merged = mergeContacts(homepageContacts, ...contactPages);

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
 * Look at up to 2 contact pages. A homepage that already shows both an email
 * and a phone skips them entirely; otherwise the candidates are read in
 * PARALLEL with a tight budget, because contact pages are the slowest part of
 * enrichment and their wall-clock cost used to be paid twice over.
 */
async function crawlContactPages(
    client: AngiClient,
    websiteUrl: string,
    homeHtml: string,
): Promise<WebsiteContactResult[]> {
    const home = extractContactsFromHtml(homeHtml);
    if (home.emails.length > 0 && home.phones.length > 0) return [];

    const baseUrl = new URL(websiteUrl);
    const standardPaths = ['/contact', '/contact-us', '/about', '/about-us'];

    // Prefer contact/about links actually present on the homepage.
    const linked: string[] = [];
    const linkPattern = /href=["']([^"']+)["']/gi;
    let linkMatch: RegExpExecArray | null;
    while ((linkMatch = linkPattern.exec(homeHtml)) !== null) {
        const href = linkMatch[1];
        if (/contact|about/i.test(href)) {
            try {
                const linkUrl = new URL(href, baseUrl);
                if (linkUrl.hostname === baseUrl.hostname) linked.push(linkUrl.pathname);
            } catch { /* ignore */ }
        }
    }

    const unique = [...new Set([...linked, ...standardPaths])].slice(0, 2);
    const results = await Promise.all(
        unique.map(async (path) => {
            const html = await client.fetchSiteHtml(`${baseUrl.origin}${path}`, CONTACT_TIMEOUT_MS);
            return html ? extractContactsFromHtml(html) : null;
        }),
    );

    return results.filter((page): page is WebsiteContactResult => page !== null);
}
