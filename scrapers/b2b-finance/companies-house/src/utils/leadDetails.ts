/**
 * Lead-detail discovery for collected companies.
 *
 * Strategy: derive the company's likely own site from its registered name
 * (verified by confirming the site really is about that company), then extract
 * public contact details from the site's homepage and a couple of contact
 * pages. A public search lookup is kept as a last-resort fallback.
 *
 * The result is additive only — companies without findable details are still
 * saved with empty contact fields, so run cost and timing stay predictable.
 */

import type { LeadDetails } from '../types.js';
import type { CompaniesHouseClient } from './companiesHouseClient.js';
import { extractContactsFromHtml, normalizeWebsiteUrl, visibleText, type WebsiteContactResult } from './websiteContact.js';

const EMPTY: LeadDetails = {
    website: null, email: null, emails: [],
    phone: null, phones: [], socials: {},
};

/** Request budget per company so one lookup can never dominate a run. */
const MAX_SITE_ATTEMPTS = 5;

/** Candidate sites must answer quickly or be skipped — enrichment stays bounded. */
const CANDIDATE_TIMEOUT_MS = 6_000;

/** Words that never identify a company on their own. */
const GENERIC_WORDS = new Set([
    'limited', 'ltd', 'plc', 'llp', 'lp', 'cic', 'cic', 'company', 'co',
    'group', 'holdings', 'holding', 'international', 'global', 'trust',
    'partners', 'partnership', 'the', 'and', 'of', 'uk', 'gb', 'britain',
    'services', 'solutions', 'consulting', 'consultancy', 'management',
    'properties', 'investments', 'enterprises', 'solutions', 'trading',
]);

const DOMAIN_SUFFIXES = ['co.uk', 'com', 'uk'];

function nameWords(companyName: string): string[] {
    return companyName
        .toLowerCase()
        .replace(/[^a-z0-9 ]+/g, ' ')
        .split(/\s+/)
        .filter(Boolean);
}

/** Candidate domain labels, most specific first. */
export function candidateDomainLabels(companyName: string): string[] {
    const words = nameWords(companyName);
    if (!words.length) return [];

    const core = words.filter((word) => !GENERIC_WORDS.has(word));
    const labels = [
        core.join(''),
        core[0] ?? '',
        core.join('-'),
        words.join(''),
        core.slice(0, 2).join(''),
    ];

    return [...new Set(labels.filter((label) => label.length >= 3 && /^[a-z0-9-]+$/.test(label)))];
}

function escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * True when the page really is about this company: its distinctive name words
 * appear in order, written as separate words. This rejects lookalikes that only
 * share a compacted brand string (a consultancy "Clear Stream" never matches a
 * site that only ever writes "Clearstream").
 */
export function pageNamesCompany(pageText: string, companyName: string): boolean {
    const core = nameWords(companyName).filter((word) => !GENERIC_WORDS.has(word) && word.length >= 2);
    if (!core.length) return false;

    if (core.length === 1) return pageText.includes(core[0]);

    const pattern = new RegExp(core.map(escapeRegExp).join('[\\s\\-_.·]+'), 'i');
    return pattern.test(pageText);
}

/** Fetch a candidate site and confirm it really is about this company. */
async function verifyCandidateSite(
    client: CompaniesHouseClient,
    url: string,
    companyName: string,
): Promise<{ url: string; html: string } | null> {
    const html = await client.fetchPublicPage(url, { timeoutMs: CANDIDATE_TIMEOUT_MS }).catch(() => null);
    if (!html) return null;

    if (!pageNamesCompany(visibleText(html).toLowerCase(), companyName)) return null;

    const normalized = normalizeWebsiteUrl(url);
    return normalized ? { url: normalized, html } : null;
}

/** Derive the company's own site from its registered name, then verify it. */
async function findWebsiteByDerivation(
    client: CompaniesHouseClient,
    companyName: string,
): Promise<{ url: string; html: string } | null> {
    const labels = candidateDomainLabels(companyName);
    if (!labels.length) return null;
    let attempts = 0;

    for (const label of labels) {
        for (const suffix of DOMAIN_SUFFIXES) {
            if (attempts >= MAX_SITE_ATTEMPTS) return null;
            attempts += 1;
            const verified = await verifyCandidateSite(client, `https://${label}.${suffix}`, companyName);
            if (verified) return verified;
        }
    }
    return null;
}

/* ── Last-resort public search lookup ─────────────────────── */

interface SearchHit {
    url: string;
    snippet: string;
}

function parseSearchResults(html: string): SearchHit[] {
    const hits: SearchHit[] = [];
    const resultPattern = /<a[^>]*class="result__a"[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi;
    const snippetPattern = /<a[^>]*class="result__snippet"[^>]*>([\s\S]*?)<\/a>/gi;

    const urls: string[] = [];
    let urlMatch: RegExpExecArray | null;
    while ((urlMatch = resultPattern.exec(html)) !== null) {
        const rawUrl = urlMatch[1];
        try {
            const parsed = new URL(rawUrl, 'https://duckduckgo.com');
            urls.push(parsed.searchParams.get('uddg') || rawUrl);
        } catch {
            urls.push(rawUrl);
        }
    }

    const snippets: string[] = [];
    let snippetMatch: RegExpExecArray | null;
    while ((snippetMatch = snippetPattern.exec(html)) !== null) {
        snippets.push(snippetMatch[1].replace(/<[^>]+>/g, '').trim());
    }

    for (let i = 0; i < urls.length && i < 10; i += 1) {
        hits.push({ url: urls[i], snippet: snippets[i] || '' });
    }
    return hits;
}

/** Sites that profile companies rather than belong to the company. */
const DIRECTORY_DOMAINS = [
    'companieshouse.gov.uk', 'company-information.service.gov.uk', 'opencorporates.com',
    'endole.co.uk', 'duedil.com', 'companycheck.co.uk', 'bizdb.co.uk', 'globaldatabase.com',
    'zoominfo.com', 'rocketreach.co', 'apollo.io', 'lusha.com', 'hunter.io', 'leadiq.com',
    'crunchbase.com', 'pitchbook.com', 'cbinsights.com', 'growjo.com', 'craft.co',
    'bizapedia.com', 'manta.com', 'buzzfile.com', 'seamless.ai', 'signalhire.com',
    'bloomberg.com', 'reuters.com', 'ft.com', 'theguardian.com', 'bbc.co.uk',
    'linkedin.com', 'facebook.com', 'instagram.com', 'twitter.com', 'x.com',
    'wikipedia.org', 'wikidata.org', 'yell.com', 'yelp.com', 'thomsonlocal.com',
    'glassdoor.com', 'indeed.com', 'reed.co.uk', 'totaljobs.com', 'wellfound.com',
    'google.com', 'bing.com', 'duckduckgo.com', 'youtube.com', 'github.com',
    'gov.uk', 'trustpilot.com', 'companiesintheuk.co.uk', 'findcompany.co.uk',
    'thegazette.co.uk', 'endole.com', 'company-information.service.gov.uk',
];

function isDirectoryUrl(url: string): boolean {
    const lower = url.toLowerCase();
    if (DIRECTORY_DOMAINS.some((domain) => lower.includes(domain))) return true;
    if (/\/(c|companies|company|company-profile|organization|organisation|profile)\/[\w-]{4,}/.test(lower)) {
        return true;
    }
    if (/\/[\w-]+-\d{4,}(\.html?)?($|\?|\/)/.test(lower)) return true;
    return false;
}

function findBestWebsite(hits: SearchHit[], companyName: string): string | null {
    const nameLower = companyName.toLowerCase();
    const nameCompact = nameLower.replace(/[^a-z0-9]/g, '');

    const scored = hits.map((hit) => {
        let score = 0;
        const url = hit.url.toLowerCase();
        const snippet = hit.snippet.toLowerCase();

        if (isDirectoryUrl(url)) score -= 100;

        const host = (() => {
            try {
                return new URL(hit.url).hostname.replace(/^www\./, '');
            } catch {
                return '';
            }
        })();
        const hostCompact = host.replace(/[^a-z0-9]/g, '');

        if (nameCompact && hostCompact.includes(nameCompact)) score += 14;
        else if (hostCompact && nameCompact.slice(0, 6) && hostCompact.includes(nameCompact.slice(0, 6))) score += 6;
        if (snippet.includes(nameLower)) score += 5;

        return { ...hit, score };
    });

    scored.sort((a, b) => b.score - a.score);
    for (const hit of scored) {
        if (hit.score > 0) {
            const normalized = normalizeWebsiteUrl(hit.url);
            if (normalized) return normalized;
        }
    }
    return null;
}

async function findWebsiteBySearch(client: CompaniesHouseClient, companyName: string): Promise<string | null> {
    const query = `"${companyName.trim()}" website`;
    const searchUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;

    for (let attempt = 0; attempt < 2; attempt += 1) {
        if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 800));
        const page = await client.fetchPublicPage(searchUrl, { accept: 'text/html' }).catch(() => null);
        if (!page) continue;
        const hits = parseSearchResults(page);
        if (!hits.length) continue;
        const website = findBestWebsite(hits, companyName);
        if (website) return website;
    }
    return null;
}

/* ── Contact collection from the company's own site ───────── */

async function collectContactsForWebsite(client: CompaniesHouseClient, websiteUrl: string, knownHtml?: string): Promise<WebsiteContactResult> {
    const result: WebsiteContactResult = {
        emails: [],
        phones: [],
        socialMedia: {
            facebook: null, twitter: null, linkedin: null,
            instagram: null, youtube: null, tiktok: null, pinterest: null,
        },
    };

    const mergeIn = (page: WebsiteContactResult | null): void => {
        if (!page) return;
        for (const email of page.emails) if (!result.emails.includes(email)) result.emails.push(email);
        for (const phone of page.phones) if (!result.phones.includes(phone)) result.phones.push(phone);
        for (const [key, value] of Object.entries(page.socialMedia)) {
            if (value && !result.socialMedia[key]) result.socialMedia[key] = value;
        }
    };

    try {
        const homeHtml = knownHtml ?? (await client.fetchPublicPage(websiteUrl).catch(() => null));
        if (!homeHtml) return result;

        mergeIn(extractContactsFromHtml(homeHtml));

        // Fast path: the homepage already carried both an email and a phone.
        if (result.emails.length > 0 && result.phones.length > 0) return result;

        let origin: string;
        try {
            origin = new URL(websiteUrl).origin;
        } catch {
            return result;
        }

        const paths = new Set<string>(['/contact', '/contact-us', '/about', '/about-us']);
        const linkPattern = /href=["']([^"']+)["']/gi;
        let linkMatch: RegExpExecArray | null;
        while ((linkMatch = linkPattern.exec(homeHtml)) !== null) {
            const href = linkMatch[1];
            if (!/contact|about/i.test(href)) continue;
            try {
                const linkUrl = new URL(href, websiteUrl);
                if (linkUrl.origin === origin && paths.size < 6) paths.add(linkUrl.pathname);
            } catch {
                /* ignore malformed links */
            }
        }

        const pages = await Promise.all(
            [...paths].slice(0, 2).map((path) =>
                client
                    .fetchPublicPage(`${origin}${path}`)
                    .then((html) => extractContactsFromHtml(html))
                    .catch(() => null),
            ),
        );
        for (const page of pages) mergeIn(page);
    } catch {
        /* additive only — never fail the company row */
    }

    return result;
}

/** Discover one company's public website and its contact details. */
export async function enrichCompanyLeadDetails(
    client: CompaniesHouseClient,
    companyName: string,
    hints: { location?: string | null } = {},
): Promise<LeadDetails> {
    if (!companyName?.trim()) return EMPTY;

    let site = await findWebsiteByDerivation(client, companyName);
    let homeHtml: string | undefined = site?.html;

    if (!site) {
        const searched = await findWebsiteBySearch(client, companyName);
        if (searched) site = { url: searched, html: '' };
    }
    if (!site) return EMPTY;

    const contacts = await collectContactsForWebsite(client, site.url, homeHtml || undefined);

    const socials: Record<string, string> = {};
    for (const [key, value] of Object.entries(contacts.socialMedia)) {
        if (value) socials[key] = value;
    }

    // Report the company's own site root rather than a deep landing page.
    let homeUrl = site.url;
    try {
        const parsed = new URL(site.url);
        homeUrl = `${parsed.protocol}//${parsed.host}`;
    } catch {
        /* keep the discovered address */
    }

    void hints;
    return {
        website: homeUrl,
        email: contacts.emails[0] ?? null,
        emails: contacts.emails,
        phone: contacts.phones[0] ?? null,
        phones: contacts.phones,
        socials,
    };
}
