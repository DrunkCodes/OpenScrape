import type {
    CompanyRecord,
    GithubEnrichment,
    NormalizedInput,
    ProfileRecord,
    RunContext,
    WikidataEnrichment,
} from '../types.js';
import type { LinkedInClient } from './linkedinClient.js';
import { cleanText, toInt } from './fields.js';

const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;

/** Derive a bare domain (example.com) from a URL or website string. */
export function domainFromUrl(url: string | null | undefined): string | null {
    if (!url) return null;
    try {
        const u = url.startsWith('http') ? url : `https://${url}`;
        const host = new URL(u).hostname.replace(/^www\./, '');
        return host || null;
    } catch {
        return null;
    }
}

function slug(text: string): string {
    return text
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z]/g, '');
}

/** Generate common corporate email patterns for a person at a domain. */
export function buildCorporateEmails(firstName: string | null, lastName: string | null, domain: string | null): string[] {
    const f = firstName ? slug(firstName) : '';
    const l = lastName ? slug(lastName) : '';
    if (!domain || (!f && !l)) return [];
    const fi = f.charAt(0);
    const li = l.charAt(0);
    const patterns = new Set<string>();
    if (f && l) {
        patterns.add(`${f}.${l}`);
        patterns.add(`${f}${l}`);
        patterns.add(`${fi}${l}`);
        patterns.add(`${f}${li}`);
        patterns.add(`${f}_${l}`);
        patterns.add(`${f}-${l}`);
        patterns.add(`${l}.${f}`);
        patterns.add(`${fi}.${l}`);
    }
    if (f) patterns.add(f);
    if (l) patterns.add(l);
    return [...patterns].map((p) => `${p}@${domain}`);
}

/** Wikidata enrichment via public API (no key, no cookie). */
export async function enrichWikidata(
    name: string,
    client: LinkedInClient,
    isCompany: boolean,
): Promise<WikidataEnrichment | null> {
    if (!name) return null;
    const searchRaw = await client.guestRequest('https://www.wikidata.org/w/api.php', {
        searchParams: {
            action: 'wbsearchentities',
            search: name,
            language: 'en',
            format: 'json',
            type: 'item',
            limit: 1,
        },
        accept: 'application/json',
    });
    const search = JSON.parse(searchRaw) as { search?: { id?: string; description?: string }[] };
    const hit = search.search?.[0];
    if (!hit?.id) return null;

    const entityRaw = await client.guestRequest('https://www.wikidata.org/w/api.php', {
        searchParams: { action: 'wbgetentities', ids: hit.id, format: 'json', props: 'claims|labels' },
        accept: 'application/json',
    });
    const entity = JSON.parse(entityRaw) as {
        entities?: Record<string, { claims?: Record<string, unknown[]> }>;
    };
    const claims = entity.entities?.[hit.id]?.claims ?? {};

    const officialWebsite = firstStringValue(claims['P856']);
    const socialLinks: Record<string, string> = {};
    const twitter = firstStringValue(claims['P2002']);
    const github = firstStringValue(claims['P2037']);
    if (twitter) socialLinks.twitter = `https://twitter.com/${twitter}`;
    if (github) socialLinks.github = `https://github.com/${github}`;

    return {
        id: hit.id,
        description: cleanText(hit.description ?? '') ?? null,
        officialWebsite,
        occupations: [],
        employers: [],
        educatedAt: [],
        socialLinks,
    };
    void isCompany;
}

function firstStringValue(claim: unknown[] | undefined): string | null {
    if (!claim || !claim.length) return null;
    const c = claim[0] as { mainsnak?: { datavalue?: { value?: unknown } } };
    const v = c.mainsnak?.datavalue?.value;
    return typeof v === 'string' ? v : null;
}

/** GitHub enrichment — only when we already have a github handle/URL (no fuzzy matching). */
export async function enrichGithub(githubUrl: string, client: LinkedInClient): Promise<GithubEnrichment | null> {
    const handle = /github\.com\/([a-zA-Z0-9\-]+)/.exec(githubUrl)?.[1];
    if (!handle) return null;
    try {
        const raw = await client.guestRequest(`https://api.github.com/users/${handle}`, {
            accept: 'application/vnd.github+json',
            headers: { 'User-Agent': 'linkedin-real-time-data' },
        });
        const u = JSON.parse(raw) as Record<string, unknown>;
        if (!u['login']) return null;
        return {
            login: String(u['login']),
            name: (u['name'] as string) ?? null,
            company: (u['company'] as string) ?? null,
            blog: (u['blog'] as string) ?? null,
            location: (u['location'] as string) ?? null,
            bio: (u['bio'] as string) ?? null,
            publicRepos: toInt(u['public_repos']),
            followers: toInt(u['followers']),
            profileUrl: (u['html_url'] as string) ?? null,
        };
    } catch {
        return null;
    }
}

/** Scrape a company website homepage + contact page for emails (keyless). */
export async function enrichCompanyWebsite(
    website: string,
    client: LinkedInClient,
): Promise<{ emails: string[]; contactPageUrl: string | null }> {
    const emails = new Set<string>();
    let contactPageUrl: string | null = null;
    const base = website.startsWith('http') ? website : `https://${website}`;
    const targets = [base, `${base.replace(/\/$/, '')}/contact`, `${base.replace(/\/$/, '')}/contact-us`];

    for (const url of targets) {
        try {
            const html = await client.guestRequest(url, { accept: 'text/html' });
            for (const m of html.matchAll(EMAIL_RE)) {
                const e = m[0].toLowerCase();
                if (!/\.(png|jpg|jpeg|gif|svg|webp)$/.test(e) && !e.includes('example.') && !e.startsWith('u003')) {
                    emails.add(e);
                }
            }
            if (/contact/i.test(url) && html.length > 500) contactPageUrl = url;
            if (emails.size >= 5) break;
        } catch {
            /* ignore unreachable pages */
        }
    }
    return { emails: [...emails].slice(0, 10), contactPageUrl };
}

/** Apply all enabled enrichment sources to a profile record. */
export async function applyProfileEnrichment(
    record: ProfileRecord,
    input: NormalizedInput,
    client: LinkedInClient,
    ctx: RunContext,
): Promise<void> {
    if (!input.enableEnrichment) return;

    if (input.enrichWikidata && record.fullName) {
        try {
            record.wikidata = await enrichWikidata(record.fullName, client, false);
            if (record.wikidata?.officialWebsite && !record.websites.includes(record.wikidata.officialWebsite)) {
                record.websites.push(record.wikidata.officialWebsite);
            }
        } catch (error) {
            ctx.log.warning(`Wikidata enrichment failed for ${record.fullName}: ${(error as Error).message}`);
        }
    }

    if (input.enrichGithub) {
        const githubUrl = record.websites.find((w) => /github\.com/i.test(w)) ?? record.wikidata?.socialLinks.github;
        if (githubUrl) record.github = await enrichGithub(githubUrl, client);
    }

    if (input.enrichEmailPatterns) {
        const personalDomain = record.websites.map(domainFromUrl).find(Boolean) ?? null;
        if (personalDomain) {
            record.corporateEmails = buildCorporateEmails(record.firstName, record.lastName, personalDomain);
        }
    }
}

/** Apply all enabled enrichment sources to a company record. */
export async function applyCompanyEnrichment(
    record: CompanyRecord,
    input: NormalizedInput,
    client: LinkedInClient,
    ctx: RunContext,
): Promise<void> {
    if (!input.enableEnrichment) return;

    if (input.enrichWikidata && record.name) {
        try {
            record.wikidata = await enrichWikidata(record.name, client, true);
            if (!record.website && record.wikidata?.officialWebsite) record.website = record.wikidata.officialWebsite;
        } catch (error) {
            ctx.log.warning(`Wikidata enrichment failed for ${record.name}: ${(error as Error).message}`);
        }
    }

    if (input.enrichCompanyWebsite && record.website) {
        try {
            const { emails, contactPageUrl } = await enrichCompanyWebsite(record.website, client);
            record.emails = emails;
            record.contactPageUrl = contactPageUrl;
        } catch (error) {
            ctx.log.warning(`Website enrichment failed for ${record.name}: ${(error as Error).message}`);
        }
    }
}
