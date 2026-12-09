/**
 * strategies/websiteCrawl.ts — Stage 4: harvest contacts from an accepted
 * website. Fetches the homepage, finds contact/about/team links, and guesses a
 * few canonical paths, all within the per-depth crawl page budget.
 */
import { StrategyContext } from '../context.js';
import { CrawlContactExtract, RawEmail, RawPhone, ProfileCandidate } from '../types.js';
import { extractContacts, contactPageLinks, mergeExtracts } from './extraction.js';
import { mapLimit } from '../budget.js';

export interface CrawlResult {
  extract: CrawlContactExtract;
  pages: string[];
  orgName: string | null;
  orgDescription: string | null;
}

export interface CrawlOpts {
  /** Homepage already fetched during domain verify — skip re-download. */
  skipHome?: boolean;
  homeHtml?: string | null;
  homeUrl?: string | null;
}

export async function crawlWebsite(
  ctx: StrategyContext,
  homeUrl: string,
  maxPages: number,
  opts: CrawlOpts = {},
): Promise<CrawlResult> {
  const pages: string[] = [];
  const extracts: CrawlContactExtract[] = [];
  let orgName: string | null = null;
  let orgDescription: string | null = null;

  const fetchOne = async (url: string): Promise<CrawlContactExtract | null> => {
    if (!ctx.budget.canFetch('crawl')) return null;
    const res = await ctx.client.fetch(url, { kind: 'crawl' });
    if (!res.ok || !res.body) return null;
    pages.push(url);
    const ex = extractContacts(res.body, res.finalUrl, 'website_crawl', ctx.seed.person.nameTokens);
    if (ex.orgName) orgName = ex.orgName;
    if (ex.orgDescription) orgDescription = ex.orgDescription;
    // Namesake guard: if this crawled page never mentions the brand anywhere,
    // its contacts belong to a different business on the same domain-name twin
    // (e.g. a hot-tub shop on a path of an AI company's site) — drop profiles.
    const brandTokens = ctx.seed.brandTokens.map((t) => t.toLowerCase()).filter((t) => t.length >= 4);
    if (brandTokens.length) {
      const pageLower = res.body.toLowerCase();
      const brandMentioned = brandTokens.some((t) => pageLower.includes(t)) ||
        (ctx.seed.brand ? pageLower.includes(ctx.seed.brand.toLowerCase()) : false);
      if (!brandMentioned) {
        ex.profiles = [];
        ex.emails = ex.emails.filter((e) => e.source !== 'website_crawl');
        ex.phones = ex.phones.filter((p) => p.source !== 'website_crawl');
      }
    }
    return ex;
  };

  let homeBody = opts.homeHtml ?? null;
  let homeFinal = opts.homeUrl || homeUrl;

  if (!opts.skipHome || !homeBody) {
    const homeRes = await ctx.client.fetch(homeUrl, { kind: 'crawl' });
    if (homeRes.ok && homeRes.body) {
      homeBody = homeRes.body;
      homeFinal = homeRes.finalUrl;
    }
  }

  if (homeBody) {
    pages.push(homeFinal);
    const homeEx = extractContacts(homeBody, homeFinal, 'website_crawl', ctx.seed.person.nameTokens);
    extracts.push(homeEx);
    if (homeEx.orgName) orgName = homeEx.orgName;
    if (homeEx.orgDescription) orgDescription = homeEx.orgDescription;

    // Prefer real on-page contact links; only 1–2 guessed paths to stay fast.
    const links = contactPageLinks(homeBody, homeFinal);
    const linkPaths = links
      .map((u) => u)
      .filter((u) => {
        try {
          return /contact|about|team/i.test(new URL(u).pathname);
        } catch {
          return false;
        }
      });
    const origin = new URL(homeFinal).origin;
    const candidates: string[] = [];
    const seen = new Set<string>([homeFinal, homeUrl]);
    for (const u of [
      ...linkPaths,
      `${origin}/contact`,
      `${origin}/contact-us`,
      `${origin}/about`,
    ]) {
      if (seen.has(u)) continue;
      seen.add(u);
      candidates.push(u);
      if (candidates.length >= Math.max(0, maxPages - (opts.skipHome ? 0 : 1))) break;
    }

    if (candidates.length) {
      const extra = await mapLimit(candidates, 3, async (url) => fetchOne(url));
      for (const ex of extra) if (ex) extracts.push(ex);
    }
  }

  return {
    extract: mergeExtracts(extracts),
    pages,
    orgName,
    orgDescription,
  };
}

export type { RawEmail, RawPhone, ProfileCandidate };
