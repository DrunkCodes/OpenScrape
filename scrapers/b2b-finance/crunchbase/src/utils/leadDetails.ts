import type { NewsClient } from './newsClient.js';
import {
    extractContactsFromHtml,
    normalizeWebsiteUrl,
    type WebsiteContactResult,
} from './websiteContact.js';

/**
 * Lead-detail discovery for collected companies, ported from the proven
 * Zillow enrichment method: one public web search to find the company's own
 * website, then contact extraction from the site (homepage + contact pages).
 * Result is additive only — companies without findable details are still
 * saved with empty contact fields.
 */

export interface LeadDetailResult {
    website: string | null;
    email: string | null;
    emails: string[];
    phone: string | null;
    phones: string[];
    socials: Record<string, string>;
}

const EMPTY: LeadDetailResult = {
    website: null, email: null, emails: [],
    phone: null, phones: [], socials: {},
};

interface SearchHit {
    url: string;
    snippet: string;
}

/** Extract result links + snippets from a public search-results page. */
function parseSearchResults(html: string): SearchHit[] {
    const hits: SearchHit[] = [];
    const resultPattern = /<a[^>]*class="result__a"[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi;
    const snippetPattern = /<a[^>]*class="result__snippet"[^>]*>([\s\S]*?)<\/a>/gi;

    const urls: string[] = [];
    let urlMatch: RegExpExecArray | null;
    while ((urlMatch = resultPattern.exec(html)) !== null) {
        // Results wrap target URLs in redirects — unwrap to the real site
        const rawUrl = urlMatch[1];
        try {
            const u = new URL(rawUrl, 'https://duckduckgo.com');
            urls.push(u.searchParams.get('uddg') || rawUrl);
        } catch {
            urls.push(rawUrl);
        }
    }

    const snippets: string[] = [];
    let snipMatch: RegExpExecArray | null;
    while ((snipMatch = snippetPattern.exec(html)) !== null) {
        snippets.push(snipMatch[1].replace(/<[^>]+>/g, '').trim());
    }

    for (let i = 0; i < urls.length && i < 10; i++) {
        hits.push({ url: urls[i], snippet: snippets[i] || '' });
    }
    return hits;
}

/** Domains that profile other companies — never the company's own site. */
const DIRECTORY_DOMAINS = [
    'prospeo.io', 'leadiq.com', 'datanyze.com', 'aeroleads.com', 'coldlytics.com',
    'zoominfo.com', 'rocketreach.co', 'apollo.io', 'lusha.com', 'hunter.io',
    'crunchbase.com', 'pitchbook.com', 'cbinsights.com', 'growjo.com',
    'bloomberg.com', 'reuters.com', 'techcrunch.com', 'venturebeat.com',
    'linkedin.com', 'facebook.com', 'instagram.com', 'twitter.com', 'x.com',
    'wikipedia.org', 'wikidata.org', 'yelp.com', 'glassdoor.com',
    'indeed.com', 'builtin.com', 'angel.co', 'wellfound.com', 'producthunt.com',
    'google.com', 'bing.com', 'duckduckgo.com', 'youtube.com', 'github.com',
    'buzzfile.com', 'contactout.com', 'startupnationcentral.org',
    'opencorporates.com', 'dnb.com', 'manta.com', 'yellowpages.com',
    'bizapedia.com', 'findthecompany.com', 'zoomplace.com', 'talent.com',
    'seamless.ai', 'cybersecurityintelligence.com', 'theorg.com',
    'signalhire.com', 'getcontact.com', 'hyperiongray.com', 'craft.co',
];

function isDirectoryUrl(url: string): boolean {
    const u = url.toLowerCase();
    if (DIRECTORY_DOMAINS.some((d) => u.includes(d))) return true;
    // Directory-style path patterns: /c/<slug>, /companies/<slug>, /company/<slug>, /company_page/<slug>
    if (/\/(c|companies|company|company_page|company-profile|organization|profile)\/[\w-]{4,}/.test(u)) return true;
    // Directory profile pages: /<slug>-123456.html or /b/<slug>-123456
    if (/\/[\w-]+-\d{4,}(\.html?)?($|\?|\/)/.test(u)) return true;
    return false;
}

/** Score search results and pick the company's own website. */
function findBestWebsite(hits: SearchHit[], companyName: string): string | null {
    const nameLower = companyName.toLowerCase();
    const nameCompact = nameLower.replace(/\s+/g, '');

    const scored = hits.map((r) => {
        let score = 0;
        const url = r.url.toLowerCase();
        const snippet = r.snippet.toLowerCase();

        if (isDirectoryUrl(url)) score -= 100;

        // Prefer the company's own domain
        if (url.includes(nameCompact)) score += 10;
        if (snippet.includes(nameLower)) score += 5;

        return { ...r, score };
    });

    scored.sort((a, b) => b.score - a.score);
    for (const r of scored) {
        if (r.score > 0) {
            const normalized = normalizeWebsiteUrl(r.url);
            if (normalized) return normalized;
        }
    }
    return null;
}

/** Crawl a company website for contacts (homepage + up to 2 contact pages). */
async function crawlWebsiteForContacts(client: NewsClient, websiteUrl: string): Promise<WebsiteContactResult> {
    const result: WebsiteContactResult = {
        emails: [],
        phones: [],
        socialMedia: {
            facebook: null, twitter: null, linkedin: null,
            instagram: null, youtube: null, tiktok: null, pinterest: null,
        },
    };

    try {
        const homeHtml = await client.get(websiteUrl, {
            referer: 'https://www.google.com/',
            accept: 'text/html',
        }).then((r) => r.body).catch(() => null);
        if (!homeHtml) return result;

        const homeContacts = extractContactsFromHtml(homeHtml);
        mergeIntoResult(result, homeContacts);

        // Fast path: homepage already has email + phone
        if (result.emails.length > 0 && result.phones.length > 0) return result;

        // Crawl up to 2 contact pages in parallel (no artificial delays)
        const baseUrl = new URL(websiteUrl);
        const pathsToTry = ['/contact', '/contact-us', '/about', '/about-us', '/team'];

        const linkPattern = /href=["']([^"']+)["']/gi;
        let linkMatch: RegExpExecArray | null;
        while ((linkMatch = linkPattern.exec(homeHtml)) !== null) {
            const href = linkMatch[1];
            if (/contact|about/i.test(href)) {
                try {
                    const linkUrl = new URL(href, baseUrl);
                    if (linkUrl.hostname === baseUrl.hostname) {
                        pathsToTry.unshift(linkUrl.pathname);
                    }
                } catch { /* ignore */ }
            }
        }

        const unique = [...new Set(pathsToTry)].slice(0, 2);
        const pages = await Promise.all(unique.map(async (path) => {
            try {
                const res = await client.get(`${baseUrl.origin}${path}`, {
                    referer: websiteUrl,
                    accept: 'text/html',
                });
                return extractContactsFromHtml(res.body);
            } catch {
                return null;
            }
        }));

        for (const page of pages) {
            if (!page) continue;
            mergeIntoResult(result, page);
        }
    } catch { /* ignore */ }

    return result;
}

function mergeIntoResult(target: WebsiteContactResult, source: WebsiteContactResult): void {
    for (const e of source.emails) {
        if (!target.emails.includes(e)) target.emails.push(e);
    }
    for (const p of source.phones) {
        if (!target.phones.includes(p)) target.phones.push(p);
    }
    for (const [k, v] of Object.entries(source.socialMedia)) {
        if (v && !target.socialMedia[k]) {
            target.socialMedia[k] = v;
        }
    }
}

/** Discover one company's public website and its contact details. */
export async function enrichCompanyDetails(
    client: NewsClient,
    companyName: string,
    hints: { description?: string | null; keywords?: string[] } = {},
): Promise<LeadDetailResult> {
    if (!companyName?.trim()) return EMPTY;

    // One fast, specific public search per company. A guarded search page
    // returns no result markup — rotate and retry once before giving up.
    const query = `"${companyName}" company website contact`;
    const searchUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
    let hits: SearchHit[] = [];
    for (let attempt = 0; attempt < 2 && !hits.length; attempt += 1) {
        if (attempt > 0) client.rotateIp();
        const page = await client.get(searchUrl, {
            accept: 'text/html',
            referer: 'https://duckduckgo.com/',
        }).catch(() => null);
        if (!page) continue;
        hits = parseSearchResults(page.body);
    }
    if (!hits.length) return EMPTY;

    const website = findBestWebsite(hits, companyName);
    if (!website) return EMPTY;

    const contacts = await crawlWebsiteForContacts(client, website);

    const socials: Record<string, string> = {};
    for (const [k, v] of Object.entries(contacts.socialMedia)) {
        if (v) socials[k] = v;
    }

    void hints;
    return {
        website,
        email: contacts.emails[0] ?? null,
        emails: contacts.emails,
        phone: contacts.phones[0] ?? null,
        phones: contacts.phones,
        socials,
    };
}

