/**
 * strategies/duckDuckGo.ts — DDG HTML search. Primary SERP source.
 * The HTTP client already retries once through a fresh session on 403/429/202.
 * If the HTML still comes back empty, rotate the COUNTRY once (new IP pool) and
 * retry one last time — then give up and let the pipeline fall back to Bing.
 * No browser fallback in v1.
 */
import { SearchResult } from '../types.js';
import { StrategyContext } from '../context.js';
import { parseDdgHtml } from './serp.js';

export async function searchDuckDuckGo(ctx: StrategyContext, query: string): Promise<SearchResult[]> {
  const url = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
  const res = await ctx.client.fetch(url, { kind: 'search', retryOnBlock: true });
  let results = res.ok ? parseDdgHtml(res.body) : [];

  // A fresh session/IP is cheap and usually clears a bot-check interstitial —
  // rotate up to twice before giving up.
  for (let retry = 0; results.length === 0 && retry < 2; retry++) {
    if (!ctx.client.proxyEnabled || !ctx.budget.canFetch('search')) break;
    if (retry === 1) ctx.client.rotateCountry();
    else ctx.client.rotateSession();
    ctx.log.warn(retry === 0 ? 'ddg.empty_retry_session' : 'ddg.empty_retry_country', { query });
    const retryRes = await ctx.client.fetch(url, { kind: 'search', retryOnBlock: true });
    results = retryRes.ok ? parseDdgHtml(retryRes.body) : [];
  }

  if (results.length === 0) {
    ctx.log.info('ddg.no_results', { query });
  }
  return results;
}
