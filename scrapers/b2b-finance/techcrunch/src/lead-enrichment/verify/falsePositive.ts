/**
 * verify/falsePositive.ts — the false-positive playbook.
 *
 * This module owns the rules that turned the Airbnb/HomeAdvisor lessons into code:
 *  - short-token substring rejection (kasa ⊂ kasasa)
 *  - directory hosts never accepted as primary website
 *  - reject-page classifiers (parked, for-sale, lyrics, e-learning…)
 */
import {
  BLOCKLISTED_DIRECTORY_DOMAINS,
  REJECT_PAGE_PHRASES,
  BRAND_SUFFIXES,
  SHORT_TOKEN_LENGTH,
  KNOWN_TLDS,
} from '../lists.js';
import { domainLabel, normText } from '../util.js';

export interface BrandMatch {
  matches: boolean;
  exact: boolean;
  /** Score contribution to verification (negative = evidence AGAINST). */
  score: number;
  reason: string;
}

/** Strip www and check exact host or any multi-label suffix against the directory blocklist. */
export function isBlocklistedDomain(host: string): boolean {
  const h = host.toLowerCase().replace(/^www\./, '');
  if (BLOCKLISTED_DIRECTORY_DOMAINS.has(h)) return true;
  const parts = h.split('.');
  for (let i = 1; i < parts.length - 1; i++) {
    const suffix = parts.slice(i).join('.');
    if (BLOCKLISTED_DIRECTORY_DOMAINS.has(suffix)) return true;
  }
  return false;
}

/** Word-boundary, case-insensitive presence of `word` in `text`. */
export function hasWord(text: string, word: string): boolean {
  const w = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^a-z0-9])${w}([^a-z0-9]|$)`, 'i').test(text);
}

/**
 * Does a domain label match the brand?
 * Mirrors the spec scoring table:
 *  - exact label == token        → strong
 *  - token + service/STR suffix  → medium
 *  - long-token substring        → weak positive
 *  - short-token substring       → REJECT (kasasa lesson)
 *  - no token present            → negative
 *
 * Order-independent: strong matches always beat later short-token rejects.
 */
export function domainMatchesBrand(domain: string, brandTokens: string[], brandText: string | null): BrandMatch {
  const label = domainLabel(domain);
  if (!label) return { matches: false, exact: false, score: -30, reason: 'no domain label' };
  const tokens = brandTokens.filter((t) => t.length >= 2);
  if (tokens.length === 0) {
    // Brand is fully generic — domain alone cannot confirm identity.
    return { matches: false, exact: false, score: 0, reason: 'brand too generic for domain match' };
  }

  // Brand phrase with spaces removed, e.g. "Acme Roofing" → acmeroofing.com.
  // Checked FIRST: the full-name domain is the cleanest identity match and must
  // outrank a single-word exact token — "Valar Atomics" should prefer
  // valaratomics.com over valar.com (which may be a different company).
  const phrase = brandText && brandText.trim().includes(' ') ? normText(brandText).replace(/ /g, '') : '';
  if (phrase.length >= 6 && label.includes(phrase)) {
    const exact = label === phrase;
    return {
      matches: true,
      exact,
      score: exact ? 52 : 40,
      reason: exact ? `exact brand phrase (${phrase})` : `brand phrase in domain (${phrase})`,
    };
  }

  // Adjacent token pairs glued — "Base Power Company" → basepower.com. Covers
  // 3+ word brands whose full phrase (basepowercompany) rarely appears.
  for (let i = 0; i < tokens.length - 1; i++) {
    const pair = `${tokens[i]}${tokens[i + 1]}`;
    if (pair.length < 6) continue;
    if (label === pair) {
      return { matches: true, exact: true, score: 50, reason: `brand pair exact (${pair})` };
    }
    if (label.includes(pair)) {
      return { matches: true, exact: false, score: 40, reason: `brand pair in domain (${pair})` };
    }
  }

  let best: BrandMatch = { matches: false, exact: false, score: -25, reason: `no brand token in '${label}'` };
  let sawShortTokenSubstring = false;

  for (const token of tokens) {
    if (label === token) {
      // Exact is the strongest possible verdict — return immediately.
      return { matches: true, exact: true, score: 45, reason: `exact label match (${token})` };
    }
    if (label.startsWith(token) && label.length > token.length) {
      const rest = label.slice(token.length);
      if (rest.length >= 2 && BRAND_SUFFIXES.has(rest)) {
        const m: BrandMatch = { matches: true, exact: false, score: 32, reason: `brand + suffix '${rest}' (${token}${rest})` };
        if (m.score > best.score) best = m;
      } else if (rest.length >= 3) {
        const m: BrandMatch = { matches: true, exact: false, score: 22, reason: `brand prefix (${token}${rest})` };
        if (m.score > best.score) best = m;
      }
    }
    if (label.endsWith(token) && label.length > token.length) {
      const pre = label.slice(0, label.length - token.length);
      if (pre.length >= 3) {
        const m: BrandMatch = { matches: true, exact: false, score: 20, reason: `brand suffix (${pre}${token})` };
        if (m.score > best.score) best = m;
      }
    }
    if (label.includes(token) && label.length > token.length) {
      if (token.length <= SHORT_TOKEN_LENGTH) {
        // kasa ⊂ kasasa — remember the reject; a strong match elsewhere still wins.
        sawShortTokenSubstring = true;
      } else {
        const weak: BrandMatch = { matches: true, exact: false, score: 10, reason: `long-token substring (${token} in ${label})` };
        if (weak.score > best.score) best = weak;
      }
    }
  }

  if (sawShortTokenSubstring && best.score < 20) {
    return { matches: false, exact: false, score: -40, reason: `short-token substring reject (${tokens.find((t) => t.length <= SHORT_TOKEN_LENGTH) ?? ''} ⊂ ${label})` };
  }
  return best;
}

/** Reject-page classifier: any phrase present in title+text rejects the page. */
export function isRejectPage(title: string | null, text: string): boolean {
  const haystack = normText(`${title ?? ''} ${text}`);
  for (const phrase of REJECT_PAGE_PHRASES) {
    if (haystack.includes(phrase)) return true;
  }
  return false;
}

/** Domain-level junk: asset files, glued strings, bogus hosts, gov/edu. */
export function isJunkDomainCandidate(domain: string): boolean {
  const d = domain.toLowerCase().replace(/^www\./, '');
  if (d.length === 0 || d.length > 63) return true;
  if (/\s/.test(d)) return true;
  if (!d.includes('.')) return true;
  if (isBlocklistedDomain(d)) return true;
  if (/\.(png|jpe?g|gif|webp|svg|css|js|ico|pdf|docx?|xlsx?)$/.test(d)) return true;
  if (/\.(gov|edu|mil|int)\b/.test(d)) return true;
  if (d.includes('example.com') || d.includes('domain.com')) return true;
  const tld = d.split('.').pop() ?? '';
  if (!KNOWN_TLDS.has(tld)) return true;
  return false;
}

/** Is this hostname a directory/social platform that can never be the primary website? */
export function isDirectoryHost(host: string): boolean {
  return isBlocklistedDomain(host);
}
