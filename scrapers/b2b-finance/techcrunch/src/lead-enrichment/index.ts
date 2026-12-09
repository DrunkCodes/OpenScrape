/**
 * index.ts — public API.
 *
 *   import { enrich, enrichBatch } from 'lead-enrichment';
 *   const r = await enrich({ company: { name: 'Vacasa' }, options: { depth: 'standard' } });
 *
 * Every call is self-contained: budgets, HTTP client, proxy session, cache.
 * Also re-exports the pure helpers used by unit tests.
 */
import { EnrichInput, EnrichmentResult, NormalizedSeed } from './types.js';
import { normalizeInput, emptyResult } from './normalize.js';
import { BudgetLimits, BudgetTracker, DEPTH_BUDGETS, mapLimit } from './budget.js';
import { HttpClient } from './client.js';
import { createLogger, Logger } from './context.js';
import { ResultCache } from './cache.js';
import { fingerprint } from './util.js';
import { runPipeline } from './pipeline.js';

export type { EnrichInput, EnrichmentResult, NormalizedSeed } from './types.js';
export * from './types.js';
export { ResultCache, BudgetTracker, DEPTH_BUDGETS } from './index-internal.js';

export interface EnrichRuntime {
  /** Shared result cache (memory/disk). Omit for a cold run. */
  cache?: ResultCache | null;
  /** Logger override; default is silent in library mode. */
  log?: Logger | null;
}

/** Enrich a single lead. */
export async function enrich(input: EnrichInput, runtime: EnrichRuntime = {}): Promise<EnrichmentResult> {
  const log = runtime.log ?? createLogger(true);
  const seed = normalizeInput(input);
  const fp = seedFingerprint(seed);

  if (runtime.cache) {
    const hit = runtime.cache.get(fp);
    if (hit) {
      log.info('cache.hit', { fingerprint: fp });
      return { ...hit, cached: true };
    }
  }

  const limits: BudgetLimits = {
    maxMs: seed.options.maxMs,
    maxHttpRequests: seed.options.maxHttpRequests,
    maxDomainsToVerify: DEPTH_BUDGETS[seed.depth].maxDomainsToVerify,
    crawlPages: DEPTH_BUDGETS[seed.depth].crawlPages,
  };
  const budget = new BudgetTracker(limits, (m, d) => log.info(m, d));
  const client = new HttpClient(seed.options.proxy, budget);

  let result: EnrichmentResult;
  try {
    result = await runPipeline(seed, fp, { client, budget, limits, log });
  } catch {
    // Fixed user-safe label only — raw error text must never reach output.
    log.error('pipeline_failed');
    result = emptyResult(seed, fp, ['pipeline: unavailable']);
    result.durationMs = budget.elapsedMs;
    result.httpRequests = budget.requestsUsed;
  }

  if (runtime.cache && result.status !== 'error') {
    runtime.cache.set(fp, result);
  }
  return result;
}

/** Enrich many leads with bounded concurrency (default 4, max 8). */
export async function enrichBatch(
  inputs: EnrichInput[],
  opts: { concurrency?: number; runtime?: EnrichRuntime } = {},
): Promise<EnrichmentResult[]> {
  const concurrency = Math.max(1, Math.min(8, opts.concurrency ?? 4));
  // Share one ResultCache across the batch when caller didn't pass one.
  const runtime: EnrichRuntime = { ...(opts.runtime ?? {}) };
  if (!runtime.cache) {
    const { ResultCache } = await import('./cache.js');
    runtime.cache = new ResultCache({ maxEntries: 2_000 });
  }
  return mapLimit(inputs, concurrency, (input) => enrich(input, runtime));
}

export function seedFingerprint(seed: NormalizedSeed): string {
  return fingerprint({
    person: seed.person.fullName ?? seed.person.firstName,
    company: seed.company.name ?? seed.brand,
    location: seed.location.raw,
    domainHint: seed.company.domainHint,
    sourceUrl: seed.signals.sourceUrl,
    query: seed.signals.allText.slice(0, 200),
  });
}

/* Re-export pure helpers for tests and advanced users. */
export { normalizeInput, brandTokens, brandIsGeneric, splitFullName, parseLocation, parseQuery, industryTokens, emptyResult } from './normalize.js';
export { domainMatchesBrand, isBlocklistedDomain, isRejectPage, isJunkDomainCandidate, hasWord } from './verify/falsePositive.js';
export { validateEmail, classifyEmail, guessPatternEmails } from './verify/emailValidate.js';
export { normalizePhone, samePhone } from './verify/phoneNormalize.js';
export { verifyDomainText, acceptThreshold } from './verify/domainVerify.js';
export { verifyPersonOnText } from './verify/personVerify.js';
export { computeConfidence } from './score.js';
export { htmlText, htmlTitle, extractDomain, domainLabel, normalizeUrl } from './util.js';
export { TITLE_GENERIC, GENERIC_BRAND_WORDS, BLOCKLISTED_DIRECTORY_DOMAINS, REJECT_PAGE_PHRASES } from './lists.js';
export { createLogger } from './context.js';
