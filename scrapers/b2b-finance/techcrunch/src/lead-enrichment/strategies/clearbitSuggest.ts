/**
 * strategies/clearbitSuggest.ts — free HTTP company autocomplete → domain hints.
 * One cheap call; failure is non-fatal.
 */
import { DomainCandidate } from '../types.js';
import { StrategyContext } from '../context.js';
import { isBlocklistedDomain, isJunkDomainCandidate } from '../verify/falsePositive.js';

interface ClearbitSuggestion {
  name?: string;
  domain?: string;
  logo?: string;
}

export async function clearbitSuggest(ctx: StrategyContext, companyName: string): Promise<DomainCandidate[]> {
  const name = companyName.trim();
  if (name.length < 4) return [];
  const url = `https://autocomplete.clearbit.com/v1/companies/suggest?query=${encodeURIComponent(name)}`;
  const res = await ctx.client.fetch(url, { kind: 'search' });
  if (!res.ok) return [];

  let data: ClearbitSuggestion[];
  try {
    data = JSON.parse(res.body) as ClearbitSuggestion[];
  } catch {
    return [];
  }
  if (!Array.isArray(data)) return [];

  const out: DomainCandidate[] = [];
  const seen = new Set<string>();
  for (const item of data.slice(0, 5)) {
    const domain = (item.domain ?? '').toLowerCase().replace(/^www\./, '');
    if (!domain || seen.has(domain)) continue;
    seen.add(domain);
    if (isBlocklistedDomain(domain) || isJunkDomainCandidate(domain)) continue;
    out.push({
      domain,
      url: `https://www.${domain}`,
      source: 'clearbit',
      quickScore: 35,
      title: item.name,
    });
  }
  return out;
}
