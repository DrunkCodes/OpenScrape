/**
 * strategies/sourcePage.ts — if the seed carries a sourceUrl (e.g. an Airbnb
 * room page, a Houzz profile), fetch it FIRST and harvest everything: mailto,
 * tel, external links, socials, JSON-LD. This is the highest-precision path —
 * the source platform is literally describing this entity.
 */
import { DomainCandidate, NormalizedSeed } from '../types.js';
import { StrategyContext } from '../context.js';
import { extractContacts, extractJsonLd, externalDomains, mergeExtracts } from './extraction.js';
import { load } from 'cheerio';
import { extractDomain } from '../util.js';
import { isBlocklistedDomain, isJunkDomainCandidate } from '../verify/falsePositive.js';

export interface SourcePageResult {
  fetched: boolean;
  statusCode: number;
  emails: ReturnType<typeof extractContacts>['emails'];
  phones: ReturnType<typeof extractContacts>['phones'];
  profiles: ReturnType<typeof extractContacts>['profiles'];
  addresses: string[];
  orgName: string | null;
  orgDescription: string | null;
  domains: DomainCandidate[];
}

export async function sourcePageHarvest(ctx: StrategyContext, seed: NormalizedSeed): Promise<SourcePageResult> {
  const empty = (): SourcePageResult => ({
    fetched: false, statusCode: 0, emails: [], phones: [], profiles: [], addresses: [], orgName: null, orgDescription: null, domains: [],
  });
  const sourceUrl = seed.signals.sourceUrl;
  if (!sourceUrl) return empty();
  if (!/^https?:\/\//i.test(sourceUrl)) return empty();

  const res = await ctx.client.fetch(sourceUrl, { kind: 'sourcePage', retryOnBlock: true });
  if (!res.ok || !res.body) {
    return { ...empty(), fetched: true, statusCode: res.statusCode };
  }

  const contacts = extractContacts(res.body, res.finalUrl, 'source_page', seed.person.nameTokens);
  const jsonLd = extractJsonLd(res.body);
  const merged = mergeExtracts([contacts]);

  // External domains on the page become low-priority candidates.
  const origin = res.finalUrl;
  const domains: DomainCandidate[] = [];
  const seen = new Set<string>();
  for (const host of externalDomains(res.body, origin)) {
    if (seen.has(host)) continue;
    seen.add(host);
    if (isBlocklistedDomain(host) || isJunkDomainCandidate(host)) continue;
    // Skip the platform's own domain.
    const platform = seed.signals.sourcePlatform ? extractDomain(`https://${seed.signals.sourcePlatform}.com`) : null;
    if (platform && (host === platform || host.endsWith(`.${platform}`))) continue;
    domains.push({ domain: host, url: `https://${host}`, source: 'source_page', quickScore: 15 });
  }

  // If the page is mostly one domain, bump it.
  const $ = load(res.body);
  const mailtoDomains = new Set<string>();
  $('a[href^="mailto:"]').each((_i, el) => {
    const href = $(el).attr('href') ?? '';
    const d = extractDomain(href);
    if (d && !isBlocklistedDomain(d) && !isJunkDomainCandidate(d)) mailtoDomains.add(d);
  });
  for (const d of mailtoDomains) {
    if (seen.has(d)) continue;
    seen.add(d);
    domains.push({ domain: d, url: `https://${d}`, source: 'source_page_mailto', quickScore: 45 });
  }

  return {
    fetched: true,
    statusCode: res.statusCode,
    emails: merged.emails,
    phones: merged.phones,
    profiles: merged.profiles,
    addresses: merged.addresses,
    orgName: merged.orgName ?? jsonLd.name,
    orgDescription: merged.orgDescription ?? jsonLd.description,
    domains,
  };
}
