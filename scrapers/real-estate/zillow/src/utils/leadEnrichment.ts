/**
 * Lead enrichment utility for Zillow scraper.
 * Fills missing agent phone, email, and website when available.
 */

import type { ZillowClient } from './zillowClient.js';
import {
  extractContactsFromHtml,
  normalizeWebsiteUrl,
  type WebsiteContactResult,
} from './websiteContact.js';

export interface EnrichmentResult {
  website: string | null;
  email: string | null;
  phone: string | null;
  socialMedia: Record<string, string | null>;
  source: string;
}

/** Discover candidate contact pages for an agent. */
async function searchDuckDuckGo(
  client: ZillowClient,
  query: string,
): Promise<{ url: string; title: string; snippet: string }[]> {
  const searchUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;

  try {
    const html = await client.fetchHtml(searchUrl, { warmup: false });
    if (!html) return [];

    const results: { url: string; title: string; snippet: string }[] = [];

    // Parse DDG HTML results
    const resultPattern = /<a[^>]*class="result__a"[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi;
    const snippetPattern = /<a[^>]*class="result__snippet"[^>]*>([\s\S]*?)<\/a>/gi;

    let urlMatch;
    const urls: string[] = [];
    while ((urlMatch = resultPattern.exec(html)) !== null) {
      // DDG wraps URLs in redirects
      const rawUrl = urlMatch[1];
      const u = new URL(rawUrl, 'https://duckduckgo.com');
      const actualUrl = u.searchParams.get('uddg') || rawUrl;
      urls.push(actualUrl);
    }

    const snippets: string[] = [];
    let snipMatch;
    while ((snipMatch = snippetPattern.exec(html)) !== null) {
      snippets.push(snipMatch[1].replace(/<[^>]+>/g, '').trim());
    }

    for (let i = 0; i < urls.length && i < 10; i++) {
      results.push({
        url: urls[i],
        title: '',
        snippet: snippets[i] || '',
      });
    }

    return results;
  } catch {
    return [];
  }
}

/**
 * Find the best website URL from search results for an agent/brokerage.
 */
function findBestWebsite(
  results: { url: string; title: string; snippet: string }[],
  agentName: string,
  brokerageName: string,
): string | null {
  const agentLower = agentName.toLowerCase();
  const brokerageLower = brokerageName.toLowerCase();

  // Score each result
  const scored = results.map((r) => {
    let score = 0;
    const url = r.url.toLowerCase();
    const snippet = r.snippet.toLowerCase();

    // Prefer agent's own website
    if (url.includes(agentLower.replace(/\s+/g, ''))) score += 10;
    if (snippet.includes(agentLower)) score += 5;

    // Prefer brokerage website
    if (url.includes(brokerageLower.replace(/\s+/g, ''))) score += 8;
    if (snippet.includes(brokerageLower)) score += 4;

    // Penalize social media, directories, review sites
    if (url.includes('facebook.com') || url.includes('instagram.com')) score -= 5;
    if (url.includes('linkedin.com') || url.includes('twitter.com')) score -= 5;
    if (url.includes('yelp.com') || url.includes('realtor.com')) score -= 3;
    if (url.includes('zillow.com') || url.includes('trulia.com')) score -= 3;
    if (url.includes('google.com') || url.includes('bing.com')) score -= 10;

    // Prefer real estate related sites
    if (url.includes('realtor') || url.includes('realty') || url.includes('real-estate')) score += 3;

    return { ...r, score };
  });

  // Sort by score, return best
  scored.sort((a, b) => b.score - a.score);

  for (const r of scored) {
    if (r.score > 0) {
      const normalized = normalizeWebsiteUrl(r.url);
      if (normalized) return normalized;
    }
  }

  return null;
}

/** Enrich a single agent's contact info when missing. */
export async function enrichAgentContact(
  client: ZillowClient,
  agentName: string | null,
  brokerageName: string | null,
  propertyCity: string | null,
  propertyState: string | null,
): Promise<EnrichmentResult> {
  const empty: EnrichmentResult = {
    website: null, email: null, phone: null,
    socialMedia: { facebook: null, twitter: null, linkedin: null, instagram: null, youtube: null, tiktok: null, pinterest: null },
    source: 'none',
  };

  if (!agentName && !brokerageName) return empty;

  const cityState = [propertyCity, propertyState].filter(Boolean).join(', ');
  const results: { url: string; title: string; snippet: string }[] = [];

  if (agentName) {
    // Agent-specific query first — most precise
    const agentQuery = brokerageName
      ? `"${agentName}" "${brokerageName}" contact phone email`
      : `"${agentName}" realtor ${cityState} contact phone email`;
    results.push(...(await searchDuckDuckGo(client, agentQuery)));
  }

  // Brokerage fallback — still yields a phone/email when the agent is unknown
  if (results.length === 0 && brokerageName) {
    const brokerageQuery = `"${brokerageName}" ${cityState} contact phone email`.trim();
    results.push(...(await searchDuckDuckGo(client, brokerageQuery)));
  }

  if (results.length === 0) return empty;

  const website = findBestWebsite(results, agentName || '', brokerageName || '');
  if (!website) return empty;

  // Crawl the website for contacts (homepage + contact pages)
  const contacts = await crawlWebsiteForContacts(client, website);

  return {
    website,
    email: contacts.emails[0] ?? null,
    phone: contacts.phones[0] ?? null,
    socialMedia: contacts.socialMedia,
    source: 'enrichment',
  };
}

/**
 * Crawl a website for contacts (homepage + contact/about/team pages).
 * Inspired by LeadzKit-Web's crawlSiteForContacts.
 */
async function crawlWebsiteForContacts(
  client: ZillowClient,
  websiteUrl: string,
): Promise<WebsiteContactResult> {
  const result: WebsiteContactResult = {
    emails: [], phones: [],
    socialMedia: { facebook: null, twitter: null, linkedin: null, instagram: null, youtube: null, tiktok: null, pinterest: null },
    addresses: [],
  };

  try {
    // Fetch homepage
    const homeHtml = await client.fetchWebsiteHtml(websiteUrl);
    if (!homeHtml) return result;

    const homeContacts = extractContactsFromHtml(homeHtml);
    mergeIntoResult(result, homeContacts);

    // Fast path: if homepage has email+phone, stop immediately
    if (result.emails.length > 0 && result.phones.length > 0) return result;

    // Crawl up to 2 contact pages in parallel (no delays)
    const baseUrl = new URL(websiteUrl);
    const pathsToTry = ['/contact', '/contact-us', '/about', '/about-us', '/team'];

    // Extract contact links from homepage first
    const linkPattern = /href=["']([^"']+)["']/gi;
    let linkMatch;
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

    // Dedupe, take top 2
    const unique = [...new Set(pathsToTry)].slice(0, 2);
    const pages = await Promise.all(unique.map(async (path) => {
      try {
        const html = await client.fetchWebsiteHtml(`${baseUrl.origin}${path}`);
        return html ? extractContactsFromHtml(html) : null;
      } catch { return null; }
    }));

    for (const page of pages) {
      if (!page) continue;
      mergeIntoResult(result, page);
    }
  } catch { /* ignore */ }

  return result;
}

/**
 * Merge contacts from a source into the result (deduplicates).
 */
function mergeIntoResult(target: WebsiteContactResult, source: WebsiteContactResult): void {
  for (const e of source.emails) {
    if (!target.emails.includes(e)) target.emails.push(e);
  }
  for (const p of source.phones) {
    if (!target.phones.includes(p)) target.phones.push(p);
  }
  for (const a of source.addresses) {
    if (!target.addresses.includes(a)) target.addresses.push(a);
  }
  for (const [k, v] of Object.entries(source.socialMedia)) {
    if (v && !target.socialMedia[k as keyof typeof target.socialMedia]) {
      (target.socialMedia as Record<string, string | null>)[k] = v;
    }
  }
}
