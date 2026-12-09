/**
 * strategies/serp.ts — HTML SERP parsing for DuckDuckGo and Bing.
 *
 * Parse carefully: strip redirect wrappers (uddg=, bing /ck/), reject glued
 * junk domains, and split results into domain candidates, social profiles, and
 * weak snippet contacts (emails/phones in SERP text are weak until verified).
 */
import { load } from 'cheerio';
import { SearchResult, DomainCandidate, ProfileCandidate, RawEmail, RawPhone, NormalizedSeed } from '../types.js';
import { extractDomain } from '../util.js';
import { isBlocklistedDomain, isJunkDomainCandidate } from '../verify/falsePositive.js';
import { extractPhones, extractSocialUrls } from './extraction.js';
import { validateEmail, classifyEmail } from '../verify/emailValidate.js';

export function unwrapDdgUrl(href: string): string {
  // DDG result links are protocol-relative (//duckduckgo.com/l/?uddg=…) —
  // new URL() needs a scheme, so prepend https: before parsing.
  const absolute = href.startsWith('//') ? `https:${href}` : href;
  try {
    const u = new URL(absolute);
    if (u.hostname.endsWith('duckduckgo.com') && u.searchParams.has('uddg')) {
      const target = u.searchParams.get('uddg');
      if (target && /^https?:/i.test(target)) return target;
    }
    return absolute;
  } catch {
    return href;
  }
}

export function unwrapBingUrl(href: string): string {
  try {
    const u = new URL(href);
    if (u.hostname.endsWith('bing.com') && u.pathname.startsWith('/ck/')) {
      let enc = u.searchParams.get('u') ?? '';
      if (enc.startsWith('a1')) enc = enc.slice(2); // bing marker prefix
      if (enc) {
        let b64 = enc.replace(/-/g, '+').replace(/_/g, '/');
        while (b64.length % 4 !== 0) b64 += '=';
        const decoded = Buffer.from(b64, 'base64').toString('utf8');
        if (/^https?:/i.test(decoded)) return decoded;
      }
    }
    return href;
  } catch {
    return href;
  }
}

export function parseDdgHtml(html: string): SearchResult[] {
  const $ = load(html);
  const out: SearchResult[] = [];
  $('.result, #links .result').each((_i, el) => {
    const a = $(el).find('a.result__a').first();
    const href = unwrapDdgUrl(a.attr('href') ?? '');
    const title = a.text().trim();
    const snippet = $(el).find('.result__snippet').text().trim();
    if (href && title) out.push({ url: href, domain: extractDomain(href), title, snippet });
  });
  return out.slice(0, 12);
}

export function parseBingHtml(html: string): SearchResult[] {
  const $ = load(html);
  const out: SearchResult[] = [];
  $('li.b_algo').each((_i, el) => {
    const a = $(el).find('h2 a').first();
    const href = unwrapBingUrl(a.attr('href') ?? '');
    const title = a.text().trim();
    const snippet = $(el).find('.b_caption p').first().text().trim();
    if (href && title) out.push({ url: href, domain: extractDomain(href), title, snippet });
  });
  return out.slice(0, 12);
}

export interface SerpCandidates {
  domains: DomainCandidate[];
  profiles: ProfileCandidate[];
  emails: RawEmail[];
  phones: RawPhone[];
}

/** Convert parsed SERP results into the candidate pool (weak contacts included). */
export function serpToCandidates(results: SearchResult[], seed: NormalizedSeed, sourceLabel: string): SerpCandidates {
  const domains: DomainCandidate[] = [];
  const profiles: ProfileCandidate[] = [];
  const emails: RawEmail[] = [];
  const phones: RawPhone[] = [];
  const seenDomains = new Set<string>();

  for (const r of results) {
    if (!r.url || !/^https?:/i.test(r.url)) continue;

    // Social profile URLs.
    for (const p of extractSocialUrls(r.url, `serp:${sourceLabel}`)) profiles.push(p);

    // Domain candidates from result URLs.
    const domain = r.domain;
    if (domain && !isBlocklistedDomain(domain) && !isJunkDomainCandidate(domain) && !seenDomains.has(domain)) {
      seenDomains.add(domain);
      domains.push({
        domain,
        url: r.url.split(/[?#]/)[0] ?? r.url,
        source: `serp:${sourceLabel}`,
        quickScore: 15,
        title: r.title,
        snippet: r.snippet.slice(0, 240),
      });
    }

    // Weak snippet contacts — kept at "low" until verified on the website.
    const snippet = `${r.title} ${r.snippet}`;
    for (const m of snippet.matchAll(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)*\.[a-zA-Z]{2,}/g)) {
      const verdict = validateEmail(m[0] ?? '');
      if (!verdict.valid || !verdict.email) continue;
      const cls = classifyEmail(verdict.email, seed.person.nameTokens);
      emails.push({
        value: verdict.email,
        type: cls.type === 'unknown' ? 'unknown' : cls.type,
        confidence: 'low',
        source: `serp_snippet:${sourceLabel}`,
        pageUrl: r.url,
      });
    }
    for (const p of extractPhones(snippet, r.url, `serp_snippet:${sourceLabel}`)) phones.push(p);
  }

  return { domains, profiles, emails, phones };
}
