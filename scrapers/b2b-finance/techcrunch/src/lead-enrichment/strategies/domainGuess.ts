/**
 * strategies/domainGuess.ts — zero-HTTP candidate generation from the brand
 * and location: acme.com, acmeroofing.com, acmeaustin.com, austinacme.com…
 * Every guess still has to pass full verification before acceptance.
 */
import { DomainCandidate, NormalizedSeed } from '../types.js';
import { GUESS_TLDS } from '../lists.js';

export function guessDomains(seed: NormalizedSeed): DomainCandidate[] {
  const out: DomainCandidate[] = [];
  const seen = new Set<string>();

  // Prefer www — residential proxies often hit apex slower (or TLS-fail) while
  // www is a warm CDN edge. verifyCandidates still retries apex if needed.
  const push = (slug: string, score: number, tld = 'com') => {
    if (!slug || slug.length < 3 || slug.length > 40) return;
    const domain = `${slug}.${tld}`;
    if (seen.has(domain)) return;
    seen.add(domain);
    out.push({
      domain,
      url: `https://www.${domain}`,
      source: 'domain_guess',
      quickScore: score,
    });
  };

  const tokens = seed.brandTokens;
  const city = seed.location.city?.toLowerCase().replace(/[^a-z0-9]/g, '') ?? '';

  const primary = tokens[0] ?? '';
  const joined = tokens.slice(0, 2).join('');
  const phrase = seed.brand ? seed.brand.toLowerCase().replace(/[^a-z0-9]/g, '') : '';

  // Only .com for zero-HTTP guesses — alternate TLDs (stripe.co) are a common
  // parked-domain false-positive. Clearbit/SERP can still surface other TLDs.
  // Multi-word brands rank the full-name guess (valaratomics.com) ABOVE the
  // first-word guess (valar.com) — the full name is the exact-match domain.
  const multi = tokens.length >= 2;
  if (primary) push(primary, multi ? 28 : 30);
  if (joined && joined !== primary) push(joined, multi ? 34 : 26);
  if (phrase && phrase !== joined && phrase !== primary) push(phrase, multi ? 32 : 24);

  if (city) {
    if (primary) push(`${primary}${city}`, 22);
    if (primary) push(`${city}${primary}`, 20);
    if (joined && joined !== primary) push(`${joined}${city}`, 18);
  }

  // On deep only, try a couple of extra TLDs for the primary slug.
  if (seed.depth === 'deep' && primary) {
    for (const tld of GUESS_TLDS.slice(1, 3)) {
      push(primary, 18, tld);
    }
  }

  return out.slice(0, 6);
}
