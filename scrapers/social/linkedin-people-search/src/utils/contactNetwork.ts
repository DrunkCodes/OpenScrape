import type { CompanyEnrichment, ProfileRecord } from '../types.js';
import type { LinkedInClient } from './linkedinClient.js';
import { parseCompanySnapshot } from '../parsers/company.js';
import { cleanText } from './fields.js';
import { domainFromUrl, primaryEmailDomain } from './domainUtils.js';

const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const PHONE_RE = /(?:\+\d{1,3}[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}/g;
const MAX_PAGE_FETCHES = 3;

const SOCIAL_DOMAINS = /github\.com|twitter\.com|x\.com|facebook\.com|instagram\.com|youtube\.com|linkedin\.com|medium\.com|tiktok\.com/i;

const companySnapshotCache = new Map<string, CompanyEnrichment | null>();
const pageFetchCache = new Map<string, string | null>();

export interface ContactNetworkResult {
    publishedEmails: string[];
    phones: string[];
    contactPageUrl: string | null;
    company: CompanyEnrichment | null;
    websitesDiscovered: string[];
    socialLinks: Record<string, string>;
    emailDomains: string[];
}

function slug(text: string): string {
    return text
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z]/g, '');
}

function isValidPhone(phone: string): boolean {
    const trimmed = phone.trim();
    if (!/^(\+\d|\(\d{3}\))/.test(trimmed)) return false;
    const digits = trimmed.replace(/\D/g, '');
    return digits.length >= 10 && digits.length <= 15;
}

function isUsefulEmail(email: string): boolean {
    const e = email.toLowerCase();
    return !/\.(png|jpg|jpeg|gif|svg|webp)$/.test(e)
        && !e.includes('example.')
        && !e.startsWith('u003')
        && !e.includes('sentry')
        && !e.includes('webpack')
        && !e.includes('noreply')
        && !e.includes('no-reply');
}

/** True when the local part plausibly refers to this person. */
export function emailMatchesPerson(
    email: string,
    firstName: string | null,
    lastName: string | null,
): boolean {
    const local = email.split('@')[0]?.toLowerCase() ?? '';
    const f = slug(firstName ?? '');
    const l = slug(lastName ?? '');
    if (!f && !l) return false;

    if (f && l) {
        if (local === `${f}.${l}` || local === `${f}${l}` || local === `${f}_${l}` || local === `${f}-${l}`) return true;
        if (local === `${f.charAt(0)}${l}` || local === `${f.charAt(0)}.${l}`) return true;
        if (local.includes(f) && local.includes(l)) return true;
    }
    if (f && f.length >= 3 && local === f) return true;
    if (l && l.length >= 3 && (local === l || local.endsWith(l))) return true;
    return false;
}

function guessDomainFromCompanyName(company: string | null): string | null {
    if (!company) return null;
    const slugName = company.toLowerCase().replace(/[^a-z0-9]+/g, '');
    if (!slugName || slugName.length < 3) return null;
    return `${slugName}.com`;
}

function isPersonalWebsite(url: string): boolean {
    const domain = domainFromUrl(url);
    return Boolean(domain && !SOCIAL_DOMAINS.test(domain));
}

function isSecondarySubdomain(url: string): boolean {
    const domain = domainFromUrl(url);
    if (!domain) return false;
    const root = primaryEmailDomain(domain);
    return root !== domain;
}

function normalizeWebsiteUrl(url: string): string {
    const domain = domainFromUrl(url);
    if (!domain) return url.startsWith('http') ? url : `https://${url}`;
    const root = primaryEmailDomain(domain);
    return `https://${root}`;
}

function collectProfileSocialLinks(record: ProfileRecord): Record<string, string> {
    const links: Record<string, string> = { ...record.socialLinks };
    const add = (key: string, url: string) => {
        if (url && !links[key]) links[key] = url;
    };

    for (const site of record.websites) {
        if (/twitter\.com|x\.com/i.test(site)) add('twitter', site);
        else if (/github\.com/i.test(site)) add('github', site);
        else if (/facebook\.com/i.test(site)) add('facebook', site);
        else if (/instagram\.com/i.test(site)) add('instagram', site);
        else if (/youtube\.com/i.test(site)) add('youtube', site);
        else if (/medium\.com/i.test(site)) add('medium', site);
    }

    return links;
}

function extractContactsFromHtml(html: string): {
    emails: string[];
    phones: string[];
    externalLinks: string[];
} {
    const emails = new Set<string>();
    const phones = new Set<string>();
    const externalLinks = new Set<string>();

    for (const match of html.matchAll(EMAIL_RE)) {
        const email = match[0].toLowerCase();
        if (isUsefulEmail(email)) emails.add(email);
    }
    for (const match of html.matchAll(PHONE_RE)) {
        const phone = cleanText(match[0]);
        if (phone && isValidPhone(phone)) phones.add(phone);
    }

    for (const match of html.matchAll(/href=["']([^"']+)["']/gi)) {
        const href = match[1]?.trim();
        if (!href || href.startsWith('#') || href.startsWith('mailto:') || href.startsWith('tel:')) continue;
        try {
            const absolute = href.startsWith('http') ? href : null;
            if (absolute) externalLinks.add(absolute.split('?')[0]);
        } catch {
            /* ignore */
        }
    }

    return {
        emails: [...emails],
        phones: [...phones],
        externalLinks: [...externalLinks],
    };
}

function findContactPageUrl(base: string, html: string): string | null {
    const normalizedBase = base.replace(/\/$/, '');
    const baseHost = domainFromUrl(base);
    for (const match of html.matchAll(/href=["']([^"']+)["']/gi)) {
        const href = match[1]?.trim();
        if (!href || !/contact/i.test(href)) continue;
        try {
            const url = href.startsWith('http') ? href : new URL(href, `${normalizedBase}/`).href;
            const host = domainFromUrl(url);
            if (host && baseHost && primaryEmailDomain(host) === primaryEmailDomain(baseHost) && /contact/i.test(url)) {
                return url.split('?')[0];
            }
        } catch {
            /* ignore */
        }
    }
    return `${normalizedBase}/contact`;
}

async function fetchPage(client: LinkedInClient, url: string): Promise<string | null> {
    const key = url.split('?')[0];
    if (pageFetchCache.has(key)) return pageFetchCache.get(key) ?? null;

    try {
        const html = await client.guestRequest(url, { accept: 'text/html' });
        pageFetchCache.set(key, html);
        return html;
    } catch {
        pageFetchCache.set(key, null);
        return null;
    }
}

async function resolveCompanySnapshot(
    client: LinkedInClient,
    companyUrl: string | null,
): Promise<CompanyEnrichment | null> {
    if (!companyUrl || !/linkedin\.com\/(company|school)\//i.test(companyUrl)) return null;
    const key = companyUrl.split('?')[0];
    if (companySnapshotCache.has(key)) return companySnapshotCache.get(key) ?? null;

    try {
        const html = await client.fetchPublicHtml(key);
        const snapshot = parseCompanySnapshot(html, key);
        const enrichment: CompanyEnrichment | null = snapshot
            ? {
                  name: snapshot.name,
                  website: snapshot.website,
                  industry: snapshot.industry,
                  companySize: snapshot.companySize,
                  employeeCount: snapshot.employeeCount,
                  headquarters: snapshot.headquarters,
                  description: snapshot.description,
                  linkedinUrl: snapshot.linkedinUrl,
              }
            : null;
        companySnapshotCache.set(key, enrichment);
        return enrichment;
    } catch {
        companySnapshotCache.set(key, null);
        return null;
    }
}

function pickBestWebsite(record: ProfileRecord, company: CompanyEnrichment | null): string | null {
    const personal = record.websites.find((site) => isPersonalWebsite(site) && !isSecondarySubdomain(site));
    if (personal) return normalizeWebsiteUrl(personal);
    if (company?.website) return normalizeWebsiteUrl(company.website);
    const fallback = record.websites.find(isPersonalWebsite);
    if (fallback) return normalizeWebsiteUrl(fallback);
    return null;
}

function collectEmailDomains(record: ProfileRecord, company: CompanyEnrichment | null): string[] {
    const domains = new Set<string>();
    for (const site of record.websites) {
        const domain = domainFromUrl(site);
        if (domain && !SOCIAL_DOMAINS.test(domain)) domains.add(primaryEmailDomain(domain));
    }
    if (company?.website) {
        const domain = domainFromUrl(company.website);
        if (domain) domains.add(primaryEmailDomain(domain));
    }
    if (!domains.size && record.currentCompany) {
        const guessed = guessDomainFromCompanyName(record.currentCompany);
        if (guessed) domains.add(guessed);
    }
    return [...domains];
}

function isShareOrTrackingUrl(url: string): boolean {
    return /sharer|share\.php|\/intent\/|\/plugins\/|click\.|redirect/i.test(url);
}

function addSocialFromLinks(links: Record<string, string>, urls: string[]): void {
    for (const url of urls) {
        if (isShareOrTrackingUrl(url)) continue;
        if (/twitter\.com\/[a-zA-Z0-9_]+/i.test(url) || /x\.com\/[a-zA-Z0-9_]+/i.test(url)) links.twitter ??= url;
        else if (/github\.com\/[a-zA-Z0-9\-]+/i.test(url)) links.github ??= url;
        else if (/facebook\.com\/[a-zA-Z0-9.]+/i.test(url)) links.facebook ??= url;
        else if (/instagram\.com\/[a-zA-Z0-9_.]+/i.test(url)) links.instagram ??= url;
        else if (/youtube\.com\/(channel|c|user|@)/i.test(url)) links.youtube ??= url;
        else if (/medium\.com\/@/i.test(url)) links.medium ??= url;
    }
}

/**
 * Bounded contact crawl: company page (if needed) → homepage → contact page.
 * Max 3 HTTP fetches per profile.
 */
export async function crawlContactNetwork(
    record: ProfileRecord,
    client: LinkedInClient,
): Promise<ContactNetworkResult> {
    let fetches = 0;
    const publishedEmails = new Set<string>();
    const phones = new Set<string>();
    const websitesDiscovered = new Set<string>();
    const socialLinks = collectProfileSocialLinks(record);
    let contactPageUrl: string | null = null;

    const companyUrls = record.experience.map((e) => e.companyUrl).filter(Boolean) as string[];
    const primaryCompanyUrl = companyUrls.find((u) => /linkedin\.com\/company\//i.test(u)) ?? companyUrls[0] ?? null;

    const needsCompany = !record.websites.some(isPersonalWebsite);
    let company: CompanyEnrichment | null = record.currentCompanyInfo ?? null;
    if (needsCompany && primaryCompanyUrl && fetches < MAX_PAGE_FETCHES) {
        const companyKey = primaryCompanyUrl.split('?')[0];
        const cached = companySnapshotCache.has(companyKey);
        company = await resolveCompanySnapshot(client, primaryCompanyUrl);
        if (!cached) fetches += 1;
        if (company) {
            record.currentCompanyInfo = company;
            if (!record.currentCompany && company.name) record.currentCompany = company.name;
            if (company.website && !record.websites.includes(company.website)) {
                record.websites.push(company.website);
                websitesDiscovered.add(company.website);
            }
        }
    }

    const bestWebsite = pickBestWebsite(record, company);
    if (bestWebsite && fetches < MAX_PAGE_FETCHES) {
        const base = bestWebsite.startsWith('http') ? bestWebsite : `https://${bestWebsite}`;
        const baseKey = base.split('?')[0];
        const homepageCached = pageFetchCache.has(baseKey);
        const homepageHtml = await fetchPage(client, base);
        if (!homepageCached) fetches += 1;

        if (homepageHtml) {
            const extracted = extractContactsFromHtml(homepageHtml);
            addSocialFromLinks(socialLinks, extracted.externalLinks);

            for (const email of extracted.emails) {
                if (emailMatchesPerson(email, record.firstName, record.lastName)) publishedEmails.add(email);
            }
            for (const phone of extracted.phones) phones.add(phone);

            const needsContactPage = !publishedEmails.size && fetches < MAX_PAGE_FETCHES;
            if (needsContactPage) {
                const contactUrl = findContactPageUrl(base, homepageHtml);
                if (contactUrl && contactUrl !== base) {
                    const contactCached = pageFetchCache.has(contactUrl.split('?')[0]);
                    const contactHtml = await fetchPage(client, contactUrl);
                    if (!contactCached) fetches += 1;
                    if (contactHtml && contactHtml.length > 500) {
                        contactPageUrl = contactUrl;
                        const contactExtracted = extractContactsFromHtml(contactHtml);
                        addSocialFromLinks(socialLinks, contactExtracted.externalLinks);
                        for (const email of contactExtracted.emails) {
                            if (emailMatchesPerson(email, record.firstName, record.lastName)) publishedEmails.add(email);
                        }
                        for (const phone of contactExtracted.phones) phones.add(phone);
                    }
                }
            }
        }
    }

    return {
        publishedEmails: [...publishedEmails].slice(0, 5),
        phones: [...phones].slice(0, 3),
        contactPageUrl,
        company,
        websitesDiscovered: [...websitesDiscovered],
        socialLinks,
        emailDomains: collectEmailDomains(record, company),
    };
}