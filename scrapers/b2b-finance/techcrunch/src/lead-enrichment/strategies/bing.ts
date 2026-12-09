/**
 * strategies/bing.ts — Bing HTML search, used as the fallback SERP source
 * when DDG returns nothing (or to widen the candidate pool at deeper depths).
 */
import { SearchResult } from '../types.js';
import { StrategyContext } from '../context.js';
import { parseBingHtml } from './serp.js';

export async function searchBing(ctx: StrategyContext, query: string): Promise<SearchResult[]> {
  const url = `https://www.bing.com/search?q=${encodeURIComponent(query)}&setlang=en&cc=us`;
  let results: SearchResult[] = [];
  // Bing intermittently serves an empty/soft-block page — retry through fresh
  // sessions (up to 2 extra attempts) before giving up.
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) {
      if (!ctx.client.proxyEnabled || !ctx.budget.canFetch('search')) break;
      ctx.client.rotateSession();
      ctx.log.warn('bing.empty_retry_session', { query, attempt });
    }
    const res = await ctx.client.fetch(url, { kind: 'search', retryOnBlock: true });
    results = res.ok ? parseBingHtml(res.body) : [];
    if (results.length > 0) break;
  }

  if (results.length === 0) {
    ctx.log.info('bing.no_results', { query });
  }
  return results;
}
