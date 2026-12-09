import type { ProfileRecord } from '../types.js';
import type { LinkedInClient } from './linkedinClient.js';
import { cleanText } from './fields.js';
import { domainFromUrl, primaryEmailDomain } from './domainUtils.js';
import { emailMatchesPerson } from './contactNetwork.js';
import { appendEmails, setPhoneNumber } from './contacts.js';

export interface WebSearchPort {
    search: (query: string, maxResults?: number) => Promise<{ urls: string[]; ms: number }>;
}

const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const PHONE_RE = /(?:\+\d{1,3}[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}/g;

const BLOCKED_URL_RE = /linkedin\.com|zoominfo\.com|rocketreach\.co|apollo\.io|lusha\.com|signalhire\.com|contactout\.com|hunter\.io|clearbit\.com|facebook\.com\/login|google\.com\/search|sharer\.php/i;
const HIGH_VALUE_PATH_RE = /contact|about|team|people|staff|bio|speaker|author|profile/i;

export type ContactConfidence = 'high' | 'medium' | 'low';

export interface DiscoveredContact {
    type: 'email' | 'phone' | 'social' | 'website';
    value: string;
    source: string;
    confidence: ContactConfidence;
    searchQuery?: string;
}

export interface IdentityDiscoveryResult {
    emails: DiscoveredContact[];
    phones: DiscoveredContact[];
    socialLinks: Record<string, string>;
    websites: string[];
    sourcesConsulted: string[];
    searchQueries: string[];
}

const pageCache = new Map<string, string | null>();

function slug(text: string): string {
    return text
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z]/g, '');
}

function guessDomainFromCompany(company: string | null): string | null {
    if (!company) return null;
    const slugName = company.toLowerCase().replace(/[^a-z0-9]+/g, '');
    if (!slugName || slugName.length < 3) return null;
    return `${slugName}.com`;
}

function isUsefulEmail(email: string): boolean {
    const e = email.toLowerCase();
    return !/\.(png|jpg|jpeg|gif|svg|webp)$/.test(e)
        && !e.includes('example.')
        && !e.includes('noreply')
        && !e.includes('no-reply')
        && !e.includes('support@')
        && !e.includes('info@')
        && !e.includes('sales@')
        && !e.includes('press@')
        && !e.includes('hello@')
        && !e.includes('contact@');
}

function isUsefulWebsite(url: string): boolean {
    return !/\.js(\?|$)|\/feed\/?$|\/comments\/feed|wp-content\/plugins|sharer\.php|wcp-consent|\/plugins\//i.test(url);
}

function isValidPhone(phone: string): boolean {
    const trimmed = phone.trim();
    if (!/^(\+\d|\(\d{3}\))/.test(trimmed)) return false;
    const digits = trimmed.replace(/\D/g, '');
    return digits.length >= 10 && digits.length <= 15;
}

/** Phone must appear near the person's name on the page (reduces footer noise). */
function phoneNearName(html: string, record: ProfileRecord, phone: string): boolean {
    const idx = html.indexOf(phone);
    if (idx < 0) return false;
    const window = html.slice(Math.max(0, idx - 250), idx + 250).toLowerCase();
    const f = (record.firstName ?? '').toLowerCase();
    const l = (record.lastName ?? '').toLowerCase();
    if (f && f.length >= 3 && window.includes(f)) return true;
    if (l && l.length >= 3 && window.includes(l)) return true;
    return false;
}

function buildBestQuery(record: ProfileRecord, companyDomain: string | null): string | null {
    const name = record.fullName?.trim();
    const company = record.currentCompany?.trim();
    if (!name) return null;
    if (name && companyDomain) return `site:${companyDomain} "${name}" email OR contact`;
    if (name && company) return `"${name}" "${company}" email OR contact`;
    return `"${name}" email OR contact`;
}

function scoreCandidateUrl(url: string, record: ProfileRecord, companyDomain: string | null): number {
    if (BLOCKED_URL_RE.test(url)) return -100;

    let score = 0;
    const lower = url.toLowerCase();
    const domain = domainFromUrl(url);
    const f = slug(record.firstName ?? '');
    const l = slug(record.lastName ?? '');

    if (companyDomain && domain && (domain === companyDomain || domain.endsWith(`.${companyDomain}`))) score += 40;
    if (f && lower.includes(f)) score += 22;
    if (l && lower.includes(l)) score += 22;
    if (HIGH_VALUE_PATH_RE.test(url)) score += 15;
    if (/github\.com/i.test(url)) score += 30;
    if (/twitter\.com|x\.com/i.test(url)) score += 20;
    if (/medium\.com|substack\.com|about\.me/i.test(url)) score += 12;

    return score;
}

function emailConfidence(
    email: string,
    record: ProfileRecord,
    companyDomain: string | null,
    source: string,
): ContactConfidence {
    if (!emailMatchesPerson(email, record.firstName, record.lastName)) return 'low';

    const domain = email.split('@')[1] ?? '';
    const onCompany = Boolean(companyDomain && (domain === companyDomain || domain.endsWith(`.${companyDomain}`)));
    const highValueSource = HIGH_VALUE_PATH_RE.test(source) || /github\.com/i.test(source);

    if (onCompany && highValueSource) return 'high';
    if (onCompany) return 'medium';
    return 'medium';
}

function extractContactsFromHtml(
    html: string,
    record: ProfileRecord,
    companyDomain: string | null,
    source: string,
): { emails: DiscoveredContact[]; phones: DiscoveredContact[]; links: string[] } {
    const emails: DiscoveredContact[] = [];
    const phones: DiscoveredContact[] = [];
    const links = new Set<string>();

    for (const match of html.matchAll(EMAIL_RE)) {
        const email = match[0].toLowerCase();
        if (!isUsefulEmail(email)) continue;
        if (!emailMatchesPerson(email, record.firstName, record.lastName)) continue;
        emails.push({
            type: 'email',
            value: email,
            source,
            confidence: emailConfidence(email, record, companyDomain, source),
        });
    }

    for (const match of html.matchAll(/mailto:([^"'?\s]+)/gi)) {
        const email = match[1]?.trim().toLowerCase();
        if (!email || !isUsefulEmail(email)) continue;
        if (!emailMatchesPerson(email, record.firstName, record.lastName)) continue;
        emails.push({ type: 'email', value: email, source, confidence: 'high' });
    }

    for (const match of html.matchAll(PHONE_RE)) {
        const phone = cleanText(match[0]);
        if (phone && isValidPhone(phone) && phoneNearName(html, record, phone)) {
            phones.push({ type: 'phone', value: phone, source, confidence: 'medium' });
        }
    }

    for (const match of html.matchAll(/href=["'](https?:\/\/[^"']+)["']/gi)) {
        const link = match[1].split('?')[0];
        if (!BLOCKED_URL_RE.test(link)) links.add(link);
    }

    return { emails, phones, links: [...links] };
}

function socialMatchesPerson(url: string, record: ProfileRecord): boolean {
    const f = slug(record.firstName ?? '');
    const l = slug(record.lastName ?? '');
    const lower = url.toLowerCase();
    if (/twitter\.com|x\.com/i.test(url)) {
        const handle = lower.split('/').pop() ?? '';
        return Boolean((f && handle.includes(f)) || (l && handle.includes(l)));
    }
    if (/github\.com/i.test(url)) {
        const handle = lower.split('/').pop() ?? '';
        return Boolean((f && handle.includes(f)) || (l && handle.includes(l)) || handle.length >= 3);
    }
    return true;
}

function addSocialFromUrl(links: Record<string, string>, url: string, record: ProfileRecord): void {
    if (!socialMatchesPerson(url, record)) return;
    if (/twitter\.com\/[a-zA-Z0-9_]+/i.test(url) || /x\.com\/[a-zA-Z0-9_]+/i.test(url)) links.twitter ??= url;
    else if (/github\.com\/[a-zA-Z0-9\-]+/i.test(url)) links.github ??= url;
    else if (/instagram\.com\/[a-zA-Z0-9_.]+/i.test(url)) links.instagram ??= url;
    else if (/medium\.com\/@/i.test(url)) links.medium ??= url;
}

async function fetchPage(client: LinkedInClient, url: string): Promise<string | null> {
    const key = url.split('?')[0];
    if (pageCache.has(key)) return pageCache.get(key) ?? null;
    try {
        const html = await client.guestRequest(url, { accept: 'text/html' });
        pageCache.set(key, html);
        return html;
    } catch {
        pageCache.set(key, null);
        return null;
    }
}

function dedupeContacts<T extends DiscoveredContact>(items: T[]): T[] {
    const seen = new Set<string>();
    const out: T[] = [];
    const rank: Record<ContactConfidence, number> = { high: 3, medium: 2, low: 1 };
    for (const item of [...items].sort((a, b) => rank[b.confidence] - rank[a.confidence])) {
        const key = `${item.type}:${item.value.toLowerCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(item);
    }
    return out;
}

function resolveCompanyDomain(record: ProfileRecord): string | null {
    for (const site of record.websites) {
        const domain = domainFromUrl(site);
        if (domain && !/linkedin\.com|github\.com|twitter\.com|x\.com|facebook\.com/i.test(domain)) {
            return primaryEmailDomain(domain);
        }
    }
    return guessDomainFromCompany(record.currentCompany);
}

/** Fast path: 1 web search + 1 page fetch per profile. */
export async function resolveIdentityContacts(
    record: ProfileRecord,
    client: LinkedInClient,
    webSearch: WebSearchPort,
): Promise<IdentityDiscoveryResult> {
    const companyDomain = resolveCompanyDomain(record);
    const query = buildBestQuery(record, companyDomain);
    const candidateUrls = new Map<string, number>();
    const allEmails: DiscoveredContact[] = [];
    const allPhones: DiscoveredContact[] = [];
    const socialLinks: Record<string, string> = {};
    const websites = new Set<string>();
    const sourcesConsulted: string[] = [];
    const searchQueries: string[] = [];

    if (query) {
        searchQueries.push(query);
        const { urls } = await webSearch.search(query, 8);
        for (const url of urls) {
            const score = scoreCandidateUrl(url, record, companyDomain);
            if (score >= 0) candidateUrls.set(url, score);
        }
    }

    const topUrl = [...candidateUrls.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
    if (topUrl) {
        const html = await fetchPage(client, topUrl);
        if (html && html.length > 200) {
            sourcesConsulted.push(topUrl);
            const extracted = extractContactsFromHtml(html, record, companyDomain, topUrl);
            allEmails.push(...extracted.emails);
            allPhones.push(...extracted.phones);
            for (const link of extracted.links) {
                addSocialFromUrl(socialLinks, link, record);
                if (isUsefulWebsite(link) && scoreCandidateUrl(link, record, companyDomain) >= 20) websites.add(link);
            }
            addSocialFromUrl(socialLinks, topUrl, record);
        }
    }

    return {
        emails: dedupeContacts(allEmails).slice(0, 5),
        phones: dedupeContacts(allPhones).slice(0, 1),
        socialLinks,
        websites: [...websites].filter(isUsefulWebsite).slice(0, 3),
        sourcesConsulted,
        searchQueries,
    };
}

export function applyIdentityDiscovery(
    record: ProfileRecord,
    discovery: IdentityDiscoveryResult,
    includeRaw = false,
): void {
    const emails = discovery.emails
        .filter((item) => item.confidence !== 'low')
        .map((item) => item.value);
    appendEmails(record, emails);

    const bestPhone = discovery.phones.find((p) => p.confidence !== 'low');
    if (bestPhone) setPhoneNumber(record, bestPhone.value);

    if (discovery.websites.length) {
        record.websites = [...new Set([...record.websites, ...discovery.websites])].slice(0, 6);
    }
    record.socialLinks = { ...record.socialLinks, ...discovery.socialLinks };

    if (includeRaw) {
        record.contactDiscovery = {
            method: 'web-identity',
            searchQueries: discovery.searchQueries,
            sources: discovery.sourcesConsulted,
            findings: [
                ...discovery.emails.map((e) => ({
                    type: e.type,
                    value: e.value,
                    source: e.source,
                    confidence: e.confidence,
                })),
                ...discovery.phones.map((p) => ({
                    type: p.type,
                    value: p.value,
                    source: p.source,
                    confidence: p.confidence,
                })),
            ],
        };
    }
}

