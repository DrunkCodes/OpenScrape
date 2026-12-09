/**
 * pipeline.ts — the orchestrator.
 *
 * Latency-first stages:
 *  0. normalize (index/normalize)
 *  1. cheap seed harvest (inline + domain_guess; optional source/clearbit)
 *  2a. early-verify strong domain guesses (skip SERP on accept)
 *  2b. SERP only if still no website
 *  3. verify remaining candidates
 *  4. contact harvest (reuse verify HTML; optional /contact crawl)
 *  5. fuse + emit
 *
 * Speed rules: never wait on Clearbit before verifying brand-strong guesses;
 * skip directory sourceUrl harvest; budgets gate every HTTP hop.
 */
import {
  CandidatePool,
  DomainCandidate,
  EnrichmentResult,
  NormalizedSeed,
  SearchResult,
  VerifiedDomain,
} from './types.js';
import { BudgetTracker, BudgetLimits, mapLimit } from './budget.js';
import { HttpClient } from './client.js';
import { Logger, StrategyContext } from './context.js';
import { inlineExtract } from './strategies/inlineExtract.js';
import { sourcePageHarvest } from './strategies/sourcePage.js';
import { clearbitSuggest } from './strategies/clearbitSuggest.js';
import { guessDomains } from './strategies/domainGuess.js';
import { searchDuckDuckGo } from './strategies/duckDuckGo.js';
import { searchBing } from './strategies/bing.js';
import { serpToCandidates } from './strategies/serp.js';
import { buildSearchQueries } from './strategies/queries.js';
import { crawlWebsite } from './strategies/websiteCrawl.js';
import { externalDomains, containsPersonName, extractContacts } from './strategies/extraction.js';
import { verifyDomainText } from './verify/domainVerify.js';
import { verifyPersonOnText } from './verify/personVerify.js';
import { domainMatchesBrand, isBlocklistedDomain, isJunkDomainCandidate } from './verify/falsePositive.js';
import { guessPatternEmails } from './verify/emailValidate.js';
import { htmlText, htmlTitle, sleep } from './util.js';
import { buildResult } from './merge.js';
import { resolveMx } from 'node:dns/promises';

export interface PipelineDeps {
  client: HttpClient;
  budget: BudgetTracker;
  limits: BudgetLimits;
  log: Logger;
}

type VerifyHit = {
  cand: DomainCandidate;
  pageText: string;
  pageTitle: string | null;
  body: string;
  verdict: ReturnType<typeof verifyDomainText>;
  finalUrl: string;
};

export async function runPipeline(seed: NormalizedSeed, fingerprint: string, deps: PipelineDeps): Promise<EnrichmentResult> {
  const { client, budget, log } = deps;
  const ctx: StrategyContext = { client, budget, seed, log };

  const pool: CandidatePool = {
    domains: [],
    profiles: [],
    emails: [],
    phones: [],
    addresses: [],
    verified: [],
    accepted: null,
    crawledUrls: [],
    strategyEvents: [],
    errors: [],
    strategiesSkipped: [],
  };
  const event = (label: string) => pool.strategyEvents.push(label);
  const verified: VerifyHit[] = [];
  let acceptedBody: string | null = null;

  /* ------------------ Stage 1: seed harvest (cheap first) ----------------- */
  const inline = inlineExtract(seed);
  pool.emails.push(...inline.emails);
  pool.phones.push(...inline.phones);
  pool.domains.push(...inline.domains);
  pool.profiles.push(...inline.profiles);
  event('inline');

  // Zero-HTTP guesses first so we can verify immediately without waiting on
  // Clearbit/source-page (those used to burn the entire `fast` wall-clock).
  pool.domains.push(...guessDomains(seed));
  event('domain_guess');

  // Skip sourceUrl harvest for directory platforms — rarely yield company sites.
  const stage1: Promise<void>[] = [];
  if (seed.signals.sourceUrl && !isDirectorySourceUrl(seed.signals.sourceUrl)) {
    stage1.push(
      sourcePageHarvest(ctx, seed)
        .then((sp) => {
          if (sp.fetched) {
            event('source_page');
            pool.emails.push(...sp.emails);
            pool.phones.push(...sp.phones);
            pool.profiles.push(...sp.profiles);
            pool.addresses.push(...sp.addresses);
            pool.domains.push(...sp.domains);
          }
        })
        .catch((err) => {
          pool.errors.push(`source_page: ${message(err)}`);
        }),
    );
  } else if (seed.signals.sourceUrl) {
    pool.strategiesSkipped.push('source_page_directory_skip');
  }

  // Clearbit is slow via residential proxies (~2–5s). Skip on `fast` when we
  // already have brand-ish domain guesses; only run on standard/deep or when
  // domain_guess produced nothing useful.
  const earlyRanked = rankDomains(pool.domains, seed);
  const hasStrongGuess = earlyRanked.some(
    (d) =>
      d.source === 'website_hint' ||
      domainMatchesBrand(d.domain, seed.brandTokens, seed.brand).score >= 40,
  );
  const wantClearbit =
    !!seed.company.name &&
    seed.company.name.length >= 4 &&
    !seed.person.firstName &&
    !(seed.depth === 'fast' && hasStrongGuess);

  if (wantClearbit) {
    stage1.push(
      clearbitSuggest(ctx, seed.company.name!)
        .then((domains) => {
          if (domains.length) event('clearbit');
          pool.domains.push(...domains);
        })
        .catch((err) => {
          pool.errors.push(`clearbit: ${message(err)}`);
        }),
    );
  } else if (seed.company.name && seed.depth === 'fast' && hasStrongGuess) {
    pool.strategiesSkipped.push('clearbit_skip_strong_guess');
  }

  // Don't block verify on Clearbit — race a short settle, then proceed.
  // Source-page (if any) still awaited briefly so mailto domains can join.
  if (stage1.length) {
    await Promise.race([
      Promise.all(stage1),
      sleep(seed.depth === 'fast' ? 1_200 : 2_500),
    ]);
  }

  /* ------------------ Stage 2a: early verify strong guesses --------------- */
  // Biggest latency win: hit the best domain first (sequential on fast).
  // When a domainHint exists, ONLY try that domain in the early pass — avoids
  // accepting parked alternate TLDs (e.g. stripe.co) before the real site.
  {
    const preRanked = rankDomains(pool.domains, seed);
    let earlyCandidates: DomainCandidate[];
    if (seed.company.domainHint) {
      const hintHost = seed.company.domainHint.toLowerCase().replace(/^www\./, '');
      const hinted = preRanked.filter(
        (d) => d.domain === hintHost || d.source === 'website_hint',
      );
      earlyCandidates = (hinted.length ? hinted : preRanked.filter((d) => d.domain === hintHost)).slice(0, 1);
      // Ensure the hint is present even if domain_guess didn't emit it.
      if (earlyCandidates.length === 0 && hintHost && !isBlocklistedDomain(hintHost)) {
        earlyCandidates = [
          {
            domain: hintHost,
            url: `https://www.${hintHost}`,
            source: 'website_hint',
            quickScore: 80,
          },
        ];
      }
    } else {
      earlyCandidates = preRanked
        .filter((d) => {
          if (d.source === 'website_hint' || d.source === 'clearbit') return true;
          return domainMatchesBrand(d.domain, seed.brandTokens, seed.brand).score >= 40;
        })
        .sort((a, b) => quickScore(b, seed) - quickScore(a, seed) || tldBias(a.domain) - tldBias(b.domain))
        .slice(0, Math.min(seed.depth === 'fast' ? 2 : 3, deps.limits.maxDomainsToVerify));
    }

    if (earlyCandidates.length > 0) {
      event('verify_early');
      // Sequential on fast: first success exits; parallel on deeper depths.
      await verifyCandidates(earlyCandidates, {
        seed,
        client,
        budget,
        pool,
        verified,
        concurrency: seed.depth === 'fast' ? 1 : 2,
      });
      applyAccepted(pool, verified, log);
      if (pool.accepted) {
        const hit = verified.find((v) => v.cand.domain === pool.accepted!.domain && v.verdict.accepted);
        acceptedBody = hit?.body ?? null;
        pool.strategiesSkipped.push('serp_skip_early_accept');
      }
    }
  }

  /* ------------------ Stage 2b: SERP only if still no website ------------- */
  if (!pool.accepted) {
    // Absorb any late Clearbit/source results that finished after the race.
    if (stage1.length) await Promise.all(stage1);

    const queries = buildSearchQueries(seed);
    let ddgResults: SearchResult[] = [];
    let bingResults: SearchResult[] = [];
    const preRanked = rankDomains(pool.domains, seed);
    const strongPre = preRanked.some(
      (d) => domainMatchesBrand(d.domain, seed.brandTokens, seed.brand).score >= 40,
    );
    // Skip SERP when we already have strong brand-matching guesses (even if
    // early verify failed — another verify pass below will try them; SERP is
    // the expensive hop).
    const skipSerp =
      strongPre &&
      (seed.company.domainHint || preRanked.length >= 2) &&
      verified.length > 0;

    if (!skipSerp && queries.length > 0 && budget.canFetch('search')) {
      let primary: 'ddg' | 'bing' | null = null;
      // Search engines serve irrelevant results for obscure brands (empty of
      // the brand token) — treat "no brand mention" like "no results" and fall
      // through to the next query/engine.
      const brandRelevant = (results: SearchResult[]): boolean => {
        const tokens = (seed.brandTokens.length ? seed.brandTokens : [seed.brand?.toLowerCase() ?? '']).filter(Boolean);
        if (!tokens.length) return results.length > 0;
        return results.some((r) => tokens.some((t) => `${r.title} ${r.url} ${r.snippet}`.toLowerCase().includes(t)));
      };
      for (let qi = 0; qi < queries.length && !primary; qi++) {
        const q0 = queries[qi] ?? '';
        if (!q0 || !budget.canFetch('search')) break;
        const bing0 = await searchBing(ctx, q0).catch((err) => {
          pool.errors.push(`bing: ${message(err)}`);
          return [] as SearchResult[];
        });
        if (brandRelevant(bing0)) {
          primary = 'bing';
          bingResults.push(...bing0);
          event('bing');
          break;
        }
        if (qi === 0) {
          const ddg0 = await searchDuckDuckGo(ctx, q0).catch((err) => {
            pool.errors.push(`ddg: ${message(err)}`);
            return [] as SearchResult[];
          });
          if (brandRelevant(ddg0)) {
            primary = 'ddg';
            ddgResults.push(...ddg0);
            event('duckduckgo');
          }
        }
      }

      const rest =
        seed.depth === 'fast'
          ? []
          : seed.depth === 'standard'
            ? strongPre || primary
              ? []
              : queries.slice(1, 2)
            : queries.slice(1, 3);
      if (primary && rest.length > 0 && budget.canFetch('search')) {
        await mapLimit(rest, 2, async (q) => {
          if (!budget.canFetch('search')) return;
          try {
            const res = primary === 'ddg' ? await searchDuckDuckGo(ctx, q) : await searchBing(ctx, q);
            (primary === 'ddg' ? ddgResults : bingResults).push(...res);
          } catch (err) {
            pool.errors.push(`${primary}: ${message(err)}`);
          }
        });
      }
    } else if (skipSerp) {
      pool.strategiesSkipped.push('serp_skip_strong_candidates');
    }

    for (const r of ddgResults) {
      const c = serpToCandidates([r], seed, 'duckduckgo');
      pool.domains.push(...c.domains);
      pool.profiles.push(...c.profiles);
      pool.emails.push(...c.emails);
      pool.phones.push(...c.phones);
    }
    for (const r of bingResults) {
      const c = serpToCandidates([r], seed, 'bing');
      pool.domains.push(...c.domains);
      pool.profiles.push(...c.profiles);
      pool.emails.push(...c.emails);
      pool.phones.push(...c.phones);
    }

    /* ------------------ Stage 3: verify remaining candidates ------------- */
    const alreadyTried = new Set(verified.map((v) => v.cand.domain));
    const ranked = rankDomains(pool.domains, seed).filter((d) => !alreadyTried.has(d.domain));
    const slots = Math.max(0, deps.limits.maxDomainsToVerify - alreadyTried.size);
    const toVerify = ranked.slice(0, slots);
    if (toVerify.length > 0) {
      event('verify');
      await verifyCandidates(toVerify, {
        seed,
        client,
        budget,
        pool,
        verified,
        concurrency: 3,
      });
      applyAccepted(pool, verified, log);
      if (pool.accepted) {
        const hit = verified.find((v) => v.cand.domain === pool.accepted!.domain && v.verdict.accepted);
        acceptedBody = hit?.body ?? acceptedBody;
      }
    }
  }

  // Record all verified domains for evidence (even on early-accept path).
  pool.verified = verified.map(
    (v): VerifiedDomain => ({
      domain: v.cand.domain,
      url: v.finalUrl,
      score: v.verdict.score,
      accepted: v.verdict.accepted,
      signals: v.verdict.signals,
      title: v.pageTitle,
      snippet: v.cand.snippet ?? null,
      personScore: 0,
      personNameFound: false,
      textSample: truncateSample(v.pageText),
    }),
  );

  /* Optional: person-mode LinkedIn/public-profile name check (1 hop). */
  if (seed.mode === 'person' && !pool.accepted && pool.profiles.length > 0 && budget.requestsLeft >= 3) {
    await checkProfileName(ctx, pool);
  }

  /* ------------------ Stage 4: harvest contacts (reuse verify HTML) ------- */
  if (pool.accepted) {
    if (acceptedBody) {
      try {
        const homeEx = extractContacts(
          acceptedBody,
          pool.accepted.url,
          'website_verify',
          seed.person.nameTokens,
        );
        pool.emails.push(...homeEx.emails);
        pool.phones.push(...homeEx.phones);
        pool.profiles.push(...homeEx.profiles);
        pool.addresses.push(...homeEx.addresses);
        pool.crawledUrls.push(pool.accepted.url);
        event('website_verify_extract');
      } catch (err) {
        pool.errors.push(`verify_extract: ${message(err)}`);
      }
    }

    // Fetch /contact etc. when the homepage lacks email OR social links — email
    // is high-value and socials usually live in a shared footer. crawlPages is
    // "extra pages beyond home".
    const needMoreContacts = pool.emails.length === 0 || pool.profiles.length === 0;
    if (needMoreContacts && deps.limits.crawlPages >= 1 && budget.canFetch('crawl')) {
      try {
        const crawl = await crawlWebsite(ctx, pool.accepted.url, deps.limits.crawlPages, {
          skipHome: Boolean(acceptedBody),
          homeHtml: acceptedBody,
          homeUrl: pool.accepted.url,
        });
        pool.crawledUrls.push(...crawl.pages);
        pool.emails.push(...crawl.extract.emails);
        pool.phones.push(...crawl.extract.phones);
        pool.profiles.push(...crawl.extract.profiles);
        pool.addresses.push(...crawl.extract.addresses);
        event('website_crawl');
      } catch (err) {
        pool.errors.push(`crawl: ${message(err)}`);
      }
    }
    for (const p of pool.profiles) {
      if (p.source === 'website_crawl' || p.source === 'website_verify') event('social');
    }
  }

  /* ------------------ Stage 5: fuse + emit -------------------------------- */
  if (seed.options.allowEmailPatternGuess && pool.accepted) {
    const guesses = guessPatternEmails(pool.accepted.domain, seed.person, pool.accepted.url);
    if (guesses.length) {
      pool.emails.push(...guesses);
      event('pattern_guess');
    }
  }

  if (pool.accepted && seed.options.verifyEmails) {
    pool.emails = await mxFilterPatternGuesses(pool.emails);
  }

  pool.strategiesSkipped = [...new Set([...pool.strategiesSkipped, ...computeSkipped(seed, pool)])];

  const result = buildResult({ seed, pool, fingerprint, durationMs: budget.elapsedMs, httpRequests: budget.requestsUsed });
  log.info('done', {
    status: result.status,
    website: result.websiteDomain,
    emails: result.emails.length,
    phones: result.phones.length,
    budget: budget.snapshot(),
    events: pool.strategyEvents,
  });
  return result;
}

/** Fetch + score a list of domain candidates; mutates `verified` / `pool.errors`. */
async function verifyCandidates(
  candidates: DomainCandidate[],
  opts: {
    seed: NormalizedSeed;
    client: HttpClient;
    budget: BudgetTracker;
    pool: CandidatePool;
    verified: VerifyHit[];
    concurrency: number;
  },
): Promise<void> {
  const { seed, client, budget, pool, verified, concurrency } = opts;
  let earlyStop = false;
  await mapLimit(candidates, concurrency, async (cand) => {
    if (earlyStop || !budget.canFetch('website')) return;
    if (verified.some((v) => v.cand.domain === cand.domain)) return;
    try {
      // Prefer www first when candidate is apex — often much faster on CDN sites
      // (vacasa.com apex ~7.5s vs www ~2.5s through residential proxies).
      const urlsToTry = candidateUrls(cand.url);
      let res: Awaited<ReturnType<HttpClient['fetch']>> | null = null;
      for (const url of urlsToTry) {
        if (!budget.canFetch('website')) break;
        // Unreachable hosts (dead domains) fail slowly through residential
        // hops — spend the www/apex budget only once per candidate.
        if (res !== null) break;
        res = await client.fetch(url, { kind: 'website' });
        if (res.ok && res.body) break;
      }
      if (!res || !res.ok || !res.body) return;
      const pageText = htmlText(res.body);
      const pageTitle = htmlTitle(res.body);
      const person =
        seed.mode === 'person'
          ? verifyPersonOnText(pageText, pageTitle, seed)
          : { score: 0, nameFound: false, signals: [] as string[] };
      const verdict = verifyDomainText({
        domain: cand.domain,
        url: res.finalUrl,
        seed,
        pageText,
        pageTitle,
        personScore: person.score,
        personNameFound: person.nameFound,
      });
      verified.push({
        cand,
        pageText,
        pageTitle,
        body: res.body,
        verdict,
        finalUrl: res.finalUrl,
      });
      if (verdict.accepted && verdict.score >= 55) earlyStop = true;
    } catch (err) {
      pool.errors.push(`verify ${cand.domain}: ${message(err)}`);
    }
  });
}

/** Lower is better — bias ranking toward .com over vanity TLDs. */
function tldBias(domain: string): number {
  if (domain.endsWith('.com')) return 0;
  if (domain.endsWith('.io') || domain.endsWith('.co')) return 1;
  if (domain.endsWith('.net') || domain.endsWith('.org')) return 2;
  return 3;
}

/** Order URLs to try: www first, then apex (skip duplicate). */
function candidateUrls(url: string): string[] {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\./i, '');
    const www = `${u.protocol}//www.${host}${u.pathname === '/' ? '' : u.pathname}${u.search}`;
    const apex = `${u.protocol}//${host}${u.pathname === '/' ? '' : u.pathname}${u.search}`;
    if (/^www\./i.test(u.hostname)) return [url, apex];
    return [www, apex];
  } catch {
    return [url];
  }
}

function applyAccepted(pool: CandidatePool, verified: VerifyHit[], log: Logger): void {
  if (pool.accepted) return;
  const acceptedList = verified
    .filter((v) => v.verdict.accepted)
    .sort((a, b) => b.verdict.score - a.verdict.score);
  if (acceptedList.length === 0) return;
  const best = acceptedList[0]!;
  pool.accepted = {
    domain: best.cand.domain,
    url: best.finalUrl,
    score: best.verdict.score,
    accepted: true,
    signals: best.verdict.signals,
    title: best.pageTitle,
    snippet: best.cand.snippet ?? null,
    personScore: 0,
    personNameFound: false,
    textSample: truncateSample(best.pageText),
    domainSource: best.cand.source,
  };
  log.info('accepted_website', {
    domain: pool.accepted.domain,
    score: pool.accepted.score,
    signals: pool.accepted.signals,
  });
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

/** Directory / marketplace URLs that waste time if harvested as "company site". */
function isDirectorySourceUrl(url: string): boolean {
  return /wellfound\.com|angel\.co|airbnb\.com|booking\.com|hotels\.com|vrbo\.com|angi\.com|homeadvisor\.com|avvo\.com|findlaw\.com|houzz\.com|yelp\.com|tripadvisor\.com|resy\.com|opentable\.com|zillow\.com|redfin\.com|psychologytoday\.com|healthgrades\.com|zocdoc\.com|vitals\.com|webmd\.com|doximity\.com|goodtherapy\.org/i.test(
    url,
  );
}

function rankDomains(domains: DomainCandidate[], seed: NormalizedSeed): DomainCandidate[] {
  const map = new Map<string, DomainCandidate>();
  for (const d of domains) {
    const prev = map.get(d.domain);
    if (!prev) {
      map.set(d.domain, d);
    } else if (quickScore(d, seed) > quickScore(prev, seed)) {
      map.set(d.domain, d);
    }
  }
  return Array.from(map.values())
    .filter((d) => !isBlocklistedDomain(d.domain) && !isJunkDomainCandidate(d.domain))
    .sort((a, b) => quickScore(b, seed) - quickScore(a, seed));
}

function quickScore(cand: DomainCandidate, seed: NormalizedSeed): number {
  let s = cand.quickScore;
  const bm = domainMatchesBrand(cand.domain, seed.brandTokens, seed.brand);
  s += bm.score * 0.5;
  // Exact brand-phrase matches (valaratomics.com for "Valar Atomics") beat
  // partial/token-only matches before any fetch happens.
  if (bm.exact) s += 8;
  if (cand.source === 'website_hint') s += 30;
  if (cand.source === 'source_page_mailto') s += 20;
  if (cand.source === 'clearbit') s += 12;
  if (cand.source.startsWith('serp:')) s += 8;
  // Prefer exact brand.com over brand.net / brandcity.com when scores are close.
  if (cand.domain.endsWith('.com') && bm.score >= 40) s += 6;
  return s;
}

/** Person mode: verify a social profile carries the person's name (1 hop). */
async function checkProfileName(ctx: StrategyContext, pool: CandidatePool): Promise<void> {
  const profile = pool.profiles.find((p) => p.platform === 'linkedin') ?? pool.profiles[0];
  if (!profile) return;
  if (!ctx.budget.canFetch('crawl')) return;
  try {
    const res = await ctx.client.fetch(profile.url, { kind: 'crawl' });
    if (!res.ok || !res.body) return;
    const text = htmlText(res.body);
    const title = htmlTitle(res.body) ?? '';
    if (containsPersonName(`${title} ${text}`, ctx.seed.person.nameTokens)) {
      pool.profiles = pool.profiles.map((p) => (p.url === profile.url ? { ...p, source: `${p.source}+name_verified` } : p));
      pool.strategyEvents.push('profile_name_verified');
      // The profile page may link the person's own site — one more domain hop.
      const origin = res.finalUrl;
      const profileDomains = externalDomains(res.body, origin)
        .filter((h) => !isBlocklistedDomain(h) && !isJunkDomainCandidate(h))
        .slice(0, 2);
      for (const host of profileDomains) {
        pool.domains.push({ domain: host, url: `https://${host}`, source: 'profile_bio', quickScore: 30 });
      }
      const ranked = rankDomains(pool.domains, ctx.seed);
      const extra = ranked.filter((d) => d.source === 'profile_bio').slice(0, 1);
      for (const cand of extra) {
        if (!ctx.budget.canFetch('website')) break;
        try {
          const res2 = await ctx.client.fetch(cand.url, { kind: 'website' });
          if (!res2.ok || !res2.body) continue;
          const pageText = htmlText(res2.body);
          const pageTitle = htmlTitle(res2.body);
          const person = verifyPersonOnText(pageText, pageTitle, ctx.seed);
          const verdict = verifyDomainText({
            domain: cand.domain,
            url: res2.finalUrl,
            seed: ctx.seed,
            pageText,
            pageTitle,
            personScore: person.score,
            personNameFound: person.nameFound,
          });
          if (verdict.accepted && !pool.accepted) {
            pool.accepted = {
              domain: cand.domain,
              url: res2.finalUrl,
              score: verdict.score,
              accepted: true,
              signals: verdict.signals,
              title: pageTitle,
              snippet: null,
              personScore: person.score,
              personNameFound: person.nameFound,
              textSample: truncateSample(pageText),
              domainSource: 'profile_bio',
            };
            ctx.log.info('accepted_website_via_profile', { domain: cand.domain, score: verdict.score });
          }
        } catch {
          ctx.log.warn('profile_bio_verify_failed', { domain: cand.domain });
        }
      }
    }
  } catch {
    /* profile fetch failure is non-fatal */
  }
}

/**
 * Drop pattern-guess emails only when the domain provably has no MX record
 * (NXDOMAIN / ENODATA). DNS timeouts keep the guess (it stays confidence
 * "low" anyway) — a flaky resolver must never silently delete contacts.
 */
async function mxFilterPatternGuesses(emails: CandidatePool['emails']): Promise<CandidatePool['emails']> {
  const pattern = emails.filter((e) => e.source === 'pattern_guess');
  if (pattern.length === 0) return emails;
  const domains = [...new Set(pattern.map((e) => e.value.split('@')[1] ?? ''))].filter(Boolean).slice(0, 3);
  const noMx = new Set<string>();
  await Promise.all(
    domains.map(async (d) => {
      try {
        const result = await Promise.race([resolveMx(d).then((mx) => mx.length > 0), sleep(2000).then(() => null)]);
        if (result === false) noMx.add(d);
      } catch {
        noMx.add(d); // ENOTFOUND / ENODATA / ENXIO → no mailbox domain
      }
    }),
  );
  return emails.filter((e) => e.source !== 'pattern_guess' || !noMx.has(e.value.split('@')[1] ?? ''));
}

function computeSkipped(seed: NormalizedSeed, pool: CandidatePool): string[] {
  const skipped: string[] = [];
  if (!seed.company.name) skipped.push('clearbit');
  if (!seed.signals.sourceUrl) skipped.push('source_page');
  if (!pool.strategyEvents.includes('bing')) skipped.push('bing');
  if (!pool.strategyEvents.includes('website_crawl')) skipped.push('website_crawl');
  if (seed.options.mode === 'person' && !seed.person.lastName) skipped.push('person_verify');
  return skipped;
}

function truncateSample(text: string): string {
  return text.replace(/\s+/g, ' ').trim().slice(0, 600);
}

/**
 * Fixed, user-safe failure labels. Raw library errors embed full locations and
 * internal details — they must never reach records, logs or webhooks.
 */
function message(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  if (/timed? ?out|ETIMEDOUT|ESOCKETTIMEDOUT|aborted|AbortError/i.test(raw)) return 'timed out';
  if (/ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|EHOSTUNREACH|ENETUNREACH|getaddrinfo|certificate|TLS|SSL/i.test(raw)) return 'connection failed';
  if (/403|429|999|forbidden|captcha|blocked/i.test(raw)) return 'temporarily blocked';
  if (/40\d/.test(raw)) return 'not available';
  if (/50\d/.test(raw)) return 'server error';
  return 'unavailable';
}
