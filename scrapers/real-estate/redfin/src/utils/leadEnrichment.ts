/**
 * Lead-detail enrichment: fills in an agent's website, email address, and social
 * profiles when the listing itself only carried a name.
 *
 * Best-effort and bounded — a failure never blocks a listing from being exported.
 */

import { hasAnyLead, type LeadDetails } from '../types.js';
import { crawlSiteForContacts, normalizeWebsiteUrl } from './websiteContact.js';

export interface LeadEnrichmentFetcher {
    /** Returns the page body, or `null` when it could not be loaded. */
    fetchHtml: (url: string, options?: { accept?: string }) => Promise<string | null>;
}

export interface CandidatePage {
    url: string;
    snippet: string;
}

export interface EnrichLeadOptions {
    /** Look for the agent's own website when the listing did not include one. */
    discoverWebsite?: boolean;
    /** How many candidate links to follow on a website (default 3). */
    maxCandidates?: number;
    /** Called with a short, user-safe note when a website is discovered. */
    onWebsiteFound?: (website: string) => void;
}

/** A quick lookup for an agent's own website. */
async function findCandidatePages(
    fetcher: LeadEnrichmentFetcher,
    agentName: string,
    brokerageName: string | null,
): Promise<CandidatePage[]> {
    const query = brokerageName
        ? `"${agentName}" "${brokerageName}" contact`
        : `"${agentName}" realtor agent contact`;

    const html = await fetcher.fetchHtml(
        `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`,
        { accept: 'text/html,application/xhtml+xml' },
    );
    if (!html) return [];

    const pages: CandidatePage[] = [];
    const linkPattern = /<a[^>]*class="result__a"[^>]*href="([^"]*)"[^>]*>/gi;
    const snippetPattern = /<a[^>]*class="result__snippet"[^>]*>([\s\S]*?)<\/a>/gi;

    const rawUrls: string[] = [];
    for (const match of html.matchAll(linkPattern)) {
        const raw = match[1];
        try {
            const resolved = new URL(raw, 'https://duckduckgo.com');
            rawUrls.push(resolved.searchParams.get('uddg') || raw);
        } catch {
            /* skip unresolvable candidates */
        }
    }

    const snippets: string[] = [];
    for (const match of html.matchAll(snippetPattern)) {
        snippets.push(match[1].replace(/<[^>]+>/g, '').trim());
    }

    for (let index = 0; index < rawUrls.length && index < 10; index += 1) {
        pages.push({ url: rawUrls[index], snippet: snippets[index] ?? '' });
    }
    return pages;
}

const DIRECTORY_HOSTS = [
    'facebook.com',
    'instagram.com',
    'linkedin.com',
    'twitter.com',
    'x.com',
    'yelp.com',
    'realtor.com',
    'zillow.com',
    'trulia.com',
    'redfin.com',
    'google.com',
    'bing.com',
    'glassdoor.com',
];

/** Picks the most likely agency/agent site out of the candidates. */
function bestWebsite(candidates: CandidatePage[], agentName: string, brokerageName: string | null): string | null {
    const agentToken = agentName.toLowerCase().replace(/\s+/g, '');
    const brokerageToken = (brokerageName ?? '').toLowerCase().replace(/\s+/g, '');

    let best: { url: string; score: number } | null = null;

    for (const candidate of candidates) {
        const url = normalizeWebsiteUrl(candidate.url);
        if (!url) continue;
        const host = new URL(url).hostname.replace(/^www\./, '');
        const text = `${url} ${candidate.snippet}`.toLowerCase();

        let score = 0;
        if (agentToken && host.replace(/[^a-z0-9]/g, '').includes(agentToken)) score += 10;
        if (agentToken && text.includes(agentToken)) score += 5;
        if (brokerageToken && host.replace(/[^a-z0-9]/g, '').includes(brokerageToken)) score += 8;
        if (brokerageToken && text.includes(brokerageToken)) score += 4;
        if (/realtor|realty|real-estate|homes|properties/i.test(host)) score += 3;
        if (DIRECTORY_HOSTS.some((directory) => host.endsWith(directory))) score -= 12;

        if (score > 0 && (!best || score > best.score)) best = { url, score };
    }

    return best?.url ?? null;
}

/**
 * Fills in whatever is still missing on a lead: website, email, social profiles.
 * Never throws.
 */
export async function enrichLead(
    fetcher: LeadEnrichmentFetcher,
    lead: LeadDetails,
    options: EnrichLeadOptions = {},
): Promise<LeadDetails> {
    const merged: LeadDetails = { ...lead };

    try {
        if (!merged.agentWebsite && merged.agentName && options.discoverWebsite !== false) {
            const candidates = await findCandidatePages(fetcher, merged.agentName, merged.brokerName);
            const website = bestWebsite(candidates, merged.agentName, merged.brokerName);
            if (website) {
                merged.agentWebsite = website;
                options.onWebsiteFound?.(website);
            }
        }

        if (merged.agentWebsite && !merged.agentEmail) {
            const site = await crawlSiteForContacts(
                (url) => fetcher.fetchHtml(url),
                merged.agentWebsite,
                { maxCandidates: options.maxCandidates ?? 3 },
            );
            if (site.emails.length) merged.agentEmail = site.emails[0];
            merged.facebook = merged.facebook ?? site.socialMedia.facebook ?? null;
            merged.linkedin = merged.linkedin ?? site.socialMedia.linkedin ?? null;
            merged.instagram = merged.instagram ?? site.socialMedia.instagram ?? null;
            merged.twitter = merged.twitter ?? site.socialMedia.twitter ?? null;
        }
    } catch {
        /* best-effort enrichment */
    }

    return merged;
}

/** True when the enrichment produced at least one usable contact point. */
export function leadHasDetails(lead: LeadDetails): boolean {
    return hasAnyLead(lead);
}
