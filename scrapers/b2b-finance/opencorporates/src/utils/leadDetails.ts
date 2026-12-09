/**
 * Lead-detail discovery for collected companies.
 *
 * Strategy, in order of cost:
 *  1. derive the company's likely own site from its registered name, verifying
 *     that the page really is about that company;
 *  2. otherwise ask a public web search for the company and score the results,
 *     skipping directory/profile pages that list companies rather than belong
 *     to them.
 * The site's homepage and a couple of contact pages then yield public contact
 * details.
 *
 * The result is additive only — companies without findable details are still
 * saved with empty contact fields, so run cost and timing stay predictable.
 */

import type { LeadDetails } from '../types.js';
import type { OpenCorporatesClient } from './openCorporatesClient.js';
import { extractContactsFromHtml, normalizeWebsiteUrl, visibleText, type WebsiteContactResult } from './websiteContact.js';

const EMPTY: LeadDetails = {
    website: null, email: null, emails: [],
    phone: null, phones: [], socials: {},
};

/** Request budget per company so one lookup can never dominate a run. */
const MAX_SITE_ATTEMPTS = 5;

/** Candidate sites must answer quickly or be skipped — enrichment stays bounded. */
const CANDIDATE_TIMEOUT_MS = 6_000;

/** Search page budget. */
const SEARCH_TIMEOUT_MS = 15_000;

/** Budget for a site the search already points at — real sites answer slower. */
const SITE_TIMEOUT_MS = 15_000;

/** Hard ceiling for finding a company's site, after which the search is skipped. */
const PER_COMPANY_DISCOVERY_MS = 30_000;

/** Separate slice for reading the site, so contacts are never the thing cut off. */
const PER_COMPANY_CONTACT_MS = 15_000;

/** Legal-entity names as they appear on a page listing many companies. */
const ENTITY_PATTERN =
    /\b[A-Z][A-Za-z0-9&.,'’\- ]{2,38}(?:Ltd|Limited|PLC|LLC|L\.L\.C\.|Inc|Incorporated|GmbH|AG|S\.A\.|S\.L\.|SL|BV|NV|AB|OY|AS|SPA|SRL|S\.r\.l\.|OOO|ZOO|KK|Pty|Pte)\b/g;

/**
 * True when a page looks like an index of many companies rather than a single
 * company's own site. Directory profiles repeat dozens of legal entity names,
 * while a company site names its own entity a few times at most.
 */
export function looksLikeCompanyIndex(pageText: string): boolean {
    const names = pageText.match(ENTITY_PATTERN) ?? [];
    return new Set(names.map((name) => name.toLowerCase())).size > 6;
}

/** Words that never identify a company on their own. */
const GENERIC_WORDS = new Set([
    // Legal forms
    'limited', 'ltd', 'plc', 'llp', 'lp', 'cic', 'company', 'co', 'inc',
    'incorporated', 'corp', 'corporation', 'llc', 'gmbh', 'sarl', 'sas',
    'sa', 'ag', 'bv', 'nv', 'pty', 'pte', 'kft', 'sp', 'zoo', 'sro',
    // Company boilerplate
    'group', 'holdings', 'holding', 'international', 'global', 'trust',
    'partners', 'partnership', 'the', 'and', 'of', 'uk', 'gb', 'britain',
    'services', 'solution', 'solutions', 'consulting', 'consultancy',
    'management', 'properties', 'property', 'investments', 'enterprises',
    'trading', 'general', 'realty', 'estate', 'estates',
    // Business descriptors — these describe the trade, not the business
    'animal', 'hospital', 'clinic', 'dental', 'dentist', 'care', 'health',
    'medical', 'clinic', 'restaurant', 'cafe', 'shop', 'store', 'market',
    'school', 'academy', 'college', 'church', 'hotel', 'travel', 'food',
    'baker', 'builder', 'builders', 'construction', 'electrical', 'plumbing',
    'roofing', 'auto', 'car', 'motoring', 'legal', 'accounting', 'tax',
    'media', 'marketing', 'design', 'digital', 'software', 'systems',
    'technology', 'new', 'old', 'first', 'royal', 'prime', 'elite', 'pro',
    'centre', 'center', 'works', 'supply', 'supplies', 'logistics',
]);

const DOMAIN_SUFFIXES = ['com', 'co.uk', 'uk'];

function nameWords(companyName: string): string[] {
    return companyName
        .toLowerCase()
        .replace(/[^a-z0-9 ]+/g, ' ')
        .split(/\s+/)
        .filter(Boolean);
}

/**
 * The words that actually identify this company. Legal forms and trade
 * descriptors are dropped; when nothing distinctive is left, the first two
 * words of the name carry the identity instead.
 */
function identityWords(companyName: string): string[] {
    const words = nameWords(companyName);
    const core = words.filter((word) => !GENERIC_WORDS.has(word) && word.length >= 3);
    if (core.length) return core;
    return words.slice(0, 2).filter((word) => word.length >= 3);
}

/** True when a host is built from the company's name. */
function hostRelatesToName(host: string, companyName: string): boolean {
    const words = nameWords(companyName);
    if (words.length < 2) return false;

    const nameCompact = words.join('');
    const hostCompact = host.replace(/^www\./, '').replace(/[^a-z0-9]/g, '');
    if (!nameCompact || !hostCompact) return false;
    if (hostCompact.includes(nameCompact)) return true;

    // "Animal Hospital & Dental Clinic" → a host built from its first two words
    const lead = `${words[0]}${words[1]}`.replace(/[^a-z0-9]/g, '');
    return lead.length >= 6 && hostCompact.includes(lead);
}

/**
 * The strongest available test that a domain really belongs to a company: it
 * carries the company's own name. Agents, formation services, and directories
 * host their clients on domains that never contain the client's name, so this
 * is what keeps an unrelated site out of a lead list.
 */
export function hostNamesCompany(host: string, companyName: string): boolean {
    const hostCompact = host.replace(/^www\./, '').replace(/[^a-z0-9]/g, '');
    if (!hostCompact) return false;

    if (identityWords(companyName).some((word) => word.length >= 4 && hostCompact.includes(word))) return true;

    const nameCompact = nameWords(companyName).join('');
    return nameCompact.length > 5 && hostCompact.includes(nameCompact);
}

/** Candidate domain labels, most specific first. */
export function candidateDomainLabels(companyName: string): string[] {
    const words = nameWords(companyName);
    const core = identityWords(companyName);
    // A name made only of generic words yields no credible domain to guess.
    if (words.length < 2 || !core.length || core.length === words.length) {
        return core.length === words.length && words.length === 1 ? [core[0]] : [];
    }

    const labels = [core.join(''), core[0], core.join('-'), core.slice(0, 2).join('')];
    return [...new Set(labels.filter((label) => label.length >= 4 && /^[a-z0-9-]+$/.test(label)))];
}

function escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * True when the page really is about this company: its distinctive name words
 * appear in order, written as separate words. This rejects lookalikes that only
 * share a compacted brand string (a "Clear Stream" consultancy never matches a
 * site that only ever writes "Clearstream", and a legal name in another language
 * never matches a global brand's site).
 */
/** Interstitials that answer 200 but are not the page we asked for. */
const CHALLENGE_MARKERS =
    /just a moment|checking your browser|enable javascript|attention required|cf-browser-verification|verify you are human|captcha/i;

export function pageNamesCompany(pageText: string, companyName: string, host?: string): boolean {
    const identity = identityWords(companyName);
    if (!identity.length) return false;

    if (identity.length === 1) return pageText.includes(identity[0]);

    // All identifying words, in order — the strongest signal.
    const strict = new RegExp(identity.map(escapeRegExp).join('[\\s\\-_.·]+'), 'i');
    if (strict.test(pageText)) return true;

    // A site whose own domain is built from the name may match on its most
    // distinctive word alone.
    return Boolean(host) && hostRelatesToName(host ?? '', companyName) && pageText.includes(identity[0]);
}

function hostOf(url: string): string {
    try {
        return new URL(url).hostname.replace(/^www\./, '');
    } catch {
        return '';
    }
}

/** Budget left for one company, or 0 once it is spent. */
function remainingMs(deadline: number, capMs: number): number {
    const left = deadline - Date.now();
    if (left <= 0) return 0;
    return Math.max(1000, Math.min(capMs, left));
}

/** Fetch a page, and once more if an interstitial answered instead of the site. */
async function fetchSitePage(
    client: OpenCorporatesClient,
    url: string,
    capMs: number,
    deadline: number,
): Promise<string | null> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
        const timeoutMs = remainingMs(deadline, capMs);
        if (timeoutMs === 0) return null;

        const html = await client.fetchPublicPage(url, { timeoutMs }).catch(() => null);
        if (!html) return null;
        if (!CHALLENGE_MARKERS.test(html.slice(0, 4000))) return html;
        if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, 1500));
    }
    return null;
}

/** Fetch a candidate site and confirm it really is about this company. */
async function verifyCandidateSite(
    client: OpenCorporatesClient,
    url: string,
    companyName: string,
    deadline: number,
    capMs = CANDIDATE_TIMEOUT_MS,
): Promise<{ url: string; html: string } | null> {
    const html = await fetchSitePage(client, url, capMs, deadline);
    if (!html) return null;

    if (!pageNamesCompany(visibleText(html).toLowerCase(), companyName, hostOf(url))) return null;
    // A page that profiles many companies belongs to a directory, not to this company.
    if (looksLikeCompanyIndex(html)) return null;

    const normalized = normalizeWebsiteUrl(url);
    return normalized ? { url: normalized, html } : null;
}

/** Derive the company's own site from its registered name, then verify it. */
async function findWebsiteByDerivation(
    client: OpenCorporatesClient,
    companyName: string,
    deadline: number,
): Promise<{ url: string; html: string } | null> {
    const labels = candidateDomainLabels(companyName);
    if (!labels.length || Date.now() > deadline) return null;

    const candidates: string[] = [];
    for (const label of labels) {
        for (const suffix of DOMAIN_SUFFIXES) {
            candidates.push(`https://${label}.${suffix}`);
            if (candidates.length >= MAX_SITE_ATTEMPTS) break;
        }
        if (candidates.length >= MAX_SITE_ATTEMPTS) break;
    }

    // Probed together so one company never costs more than a single round.
    const results = await Promise.all(
        candidates.map((candidate) => verifyCandidateSite(client, candidate, companyName, deadline)),
    );
    return results.find((result) => result !== null) ?? null;
}

/* ── Public search lookup ─────────────────────────────────── */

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
    'opencorporates.com', 'companieshouse.gov.uk', 'company-information.service.gov.uk',
    'endole.co.uk', 'endole.com', 'duedil.com', 'companycheck.co.uk', 'bizdb.co.uk',
    'globaldatabase.com', 'zoominfo.com', 'rocketreach.co', 'apollo.io', 'lusha.com',
    'hunter.io', 'leadiq.com', 'clearbit.com', 'seamless.ai', 'signalhire.com',
    'crunchbase.com', 'pitchbook.com', 'cbinsights.com', 'growjo.com', 'craft.co',
    'bizapedia.com', 'manta.com', 'buzzfile.com', 'bloomberg.com', 'reuters.com',
    'ft.com', 'theguardian.com', 'bbc.co.uk', 'wikipedia.org', 'wikidata.org',
    'linkedin.com', 'facebook.com', 'instagram.com', 'twitter.com', 'x.com',
    'yell.com', 'yelp.com', 'thomsonlocal.com', 'glassdoor.com', 'indeed.com',
    'reed.co.uk', 'totaljobs.com', 'wellfound.com', 'google.com', 'bing.com',
    'duckduckgo.com', 'youtube.com', 'github.com', 'gov.uk', 'trustpilot.com',
    'companiesintheuk.co.uk', 'findcompany.co.uk', 'thegazette.co.uk', 'dnb.com',
    'bloomberg.com', 'pitchbook.com', 'europages.co.uk', 'kompass.com', 'dnb.com',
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

async function findWebsiteBySearch(
    client: OpenCorporatesClient,
    companyName: string,
    deadline: number,
): Promise<{ url: string; html: string } | null> {
    const query = `"${companyName.trim()}" website`;
    const searchUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;

    for (let attempt = 0; attempt < 2; attempt += 1) {
        if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 800));
        if (Date.now() > deadline) return null;

        const page = await client
            .fetchPublicPage(searchUrl, { accept: 'text/html', timeoutMs: SEARCH_TIMEOUT_MS })
            .catch(() => null);
        // Only a failed lookup is worth repeating — a clean page is an answer.
        if (!page) continue;

        const hits = parseSearchResults(page);
        // A page that came back without results is treated like a missed lookup
        // and asked once more — an empty answer is the usual symptom, not proof.
        if (!hits.length) continue;

        const website = findBestWebsite(hits, companyName);
        if (!website) return null;

        // The domain must carry the company's own name. Formation agents and
        // directories host their clients on names that never contain them, so
        // this is what keeps an unrelated site out of the lead list.
        if (!hostNamesCompany(hostOf(website), companyName)) return null;

        // A search hit that names the company gets a longer look. If the page
        // turns out to be guarded or unreadable, the domain is still kept: it
        // already carries the company's own name, and the contact pass reads it
        // again on its own.
        const verified = await verifyCandidateSite(client, website, companyName, deadline, SITE_TIMEOUT_MS);
        return verified ?? { url: website, html: '' };
    }
    return null;
}

/* ── Contact collection from the company's own site ───────── */

/** Read the homepage plus a couple of contact/about pages for one site. */
async function collectContactsForWebsite(
    client: OpenCorporatesClient,
    websiteUrl: string,
    deadline: number,
    knownHtml?: string,
): Promise<WebsiteContactResult> {
    const result: WebsiteContactResult = { emails: [], phones: [], socialMedia: {} };

    const mergeIn = (page: WebsiteContactResult | null): void => {
        if (!page) return;
        for (const email of page.emails) if (!result.emails.includes(email)) result.emails.push(email);
        for (const phone of page.phones) if (!result.phones.includes(phone)) result.phones.push(phone);
        for (const [key, value] of Object.entries(page.socialMedia)) {
            if (value && !result.socialMedia[key]) result.socialMedia[key] = value;
        }
    };

    try {
        const homeHtml = knownHtml ?? (await fetchSitePage(client, websiteUrl, SITE_TIMEOUT_MS, deadline));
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
            [...paths].slice(0, 2).map((path) => {
                const timeoutMs = remainingMs(deadline, CANDIDATE_TIMEOUT_MS);
                if (timeoutMs === 0) return Promise.resolve(null);
                return client
                    .fetchPublicPage(`${origin}${path}`, { timeoutMs })
                    .then((html) => extractContactsFromHtml(html))
                    .catch(() => null);
            }),
        );
        for (const page of pages) mergeIn(page);
    } catch {
        /* additive only — never fail the company row */
    }

    return result;
}

/** Discover one company's public website and its contact details. */
export async function enrichCompanyLeadDetails(
    client: OpenCorporatesClient,
    companyName: string,
): Promise<LeadDetails> {
    if (!companyName?.trim()) return EMPTY;

    // Finding a site and reading it get their own slices, so a slow lookup can
    // never starve the contact extraction that follows it.
    const startedAt = Date.now();
    const discoveryDeadline = startedAt + PER_COMPANY_DISCOVERY_MS;

    // Derivation first (cheap, no third-party dependency), then a public search.
    let site = await findWebsiteByDerivation(client, companyName, discoveryDeadline);
    const homeHtml: string | undefined = site?.html;

    if (!site) site = await findWebsiteBySearch(client, companyName, discoveryDeadline);
    if (!site) return EMPTY;

    const contacts = await collectContactsForWebsite(
        client,
        site.url,
        Date.now() + PER_COMPANY_CONTACT_MS,
        homeHtml || undefined,
    );
    const socialCount = Object.values(contacts.socialMedia).filter(Boolean).length;

    // When the page was actually read, a site that yields nothing usable is not
    // reported as the company's website — a wrong site is worse than an empty
    // field. A domain accepted without a readable page is kept, since the
    // address itself is the answer.
    const readPage = homeHtml !== '' && homeHtml !== undefined;
    if (readPage && contacts.emails.length === 0 && contacts.phones.length === 0 && socialCount < 2) {
        return EMPTY;
    }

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

    return {
        website: homeUrl,
        email: contacts.emails[0] ?? null,
        emails: contacts.emails,
        phone: contacts.phones[0] ?? null,
        phones: contacts.phones,
        socials,
    };
}
