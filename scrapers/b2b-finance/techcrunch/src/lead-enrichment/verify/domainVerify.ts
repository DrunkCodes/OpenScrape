/**
 * verify/domainVerify.ts — homepage-level verification of a domain candidate.
 *
 * Combines string-level brand matching with on-page signals (brand text, city,
 * state, industry language, phone hint, website hint) and applies
 * seed-strength-aware accept thresholds. Pure function over page text — the
 * pipeline fetches pages, this module judges them.
 */
import { NormalizedSeed, SeedStrength } from '../types.js';
import { domainMatchesBrand, isBlocklistedDomain, isRejectPage, hasWord } from './falsePositive.js';
import { normText } from '../util.js';
import { INDUSTRY_KEYWORDS, COMMON_BRAND_WORDS } from '../lists.js';
import { samePhone } from './phoneNormalize.js';

export interface VerifyDomainInput {
  domain: string;
  url: string;
  seed: NormalizedSeed;
  pageText: string;
  pageTitle: string | null;
  /** From personVerify — 0 when not a person-mode lead. */
  personScore: number;
  personNameFound: boolean;
}

export interface DomainVerdict {
  accepted: boolean;
  score: number;
  signals: string[];
  reason: string;
}

/** Accept thresholds depend on seed strength — weak seeds need much more evidence. */
export function acceptThreshold(seed: SeedStrength): number {
  switch (seed) {
    case 'strong':
      return 50;
    case 'medium':
      return 62;
    case 'weak':
      return 78;
  }
}

export function verifyDomainText(input: VerifyDomainInput): DomainVerdict {
  const { domain, seed, pageText, pageTitle, personScore, personNameFound } = input;
  const text = normText(pageText);
  const signals: string[] = [];
  let score = 0;

  // Hard rejections first.
  if (isBlocklistedDomain(domain)) {
    return { accepted: false, score: -100, signals: ['directory host'], reason: 'directory host can never be primary website' };
  }
  if (isRejectPage(pageTitle, pageText)) {
    return { accepted: false, score: -100, signals: ['reject page'], reason: 'reject-page classifier fired' };
  }

  const isPersonMode = seed.mode === 'person';

  // --- Brand signals -------------------------------------------------------
  const brandMatch = domainMatchesBrand(domain, seed.brandTokens, seed.brand);
  score += brandMatch.score;
  // Keep both positive matches AND explicit negative verdicts (short-token
  // substring reject) visible in signals for auditability.
  if (brandMatch.matches || brandMatch.score < 0) signals.push(`brand_domain:${brandMatch.reason}`);

  if (seed.brand && !brandIsSingleGenericToken(seed)) {
    const phrase = normText(seed.brand);
    if (phrase.length >= 3 && text.includes(phrase)) {
      score += 20;
      signals.push('brand_text_on_page');
    } else if (seed.brandTokens.some((t) => t.length >= 4 && hasWord(text, t))) {
      score += 10;
      signals.push('brand_token_on_page');
    }
  }

  // --- Geo signals (local modes) ------------------------------------------
  const isLocal = seed.mode === 'business_local';
  if (seed.location.city) {
    if (hasWord(text, seed.location.city)) {
      score += isLocal ? 14 : 8;
      signals.push('city_on_page');
    }
  }
  if (seed.location.state) {
    if (hasWord(text, seed.location.state)) {
      score += 6;
      signals.push('state_on_page');
    } else if (text.includes(seed.location.state.toLowerCase())) {
      score += 4;
      signals.push('state_code_on_page');
    }
  }

  // --- Industry language ---------------------------------------------------
  if (seed.industryTokens.length > 0) {
    let found = false;
    for (const token of seed.industryTokens) {
      if (text.includes(token)) {
        found = true;
        break;
      }
    }
    if (found) {
      score += 10;
      signals.push('industry_language');
    }
  } else {
    // Fall back to any known industry lexicon hit — weak positive.
    for (const words of Object.values(INDUSTRY_KEYWORDS)) {
      if (words.some((w) => text.includes(w))) {
        score += 4;
        signals.push('industry_language_generic');
        break;
      }
    }
  }

  // --- Hint signals ---------------------------------------------------------
  if (seed.signals.phoneHint) {
    if (pageHasPhone(pageText, seed.signals.phoneHint)) {
      score += 40;
      signals.push('phone_hint_on_page');
    }
  }
  if (seed.signals.websiteHint) {
    const hintDomain = domainFromHint(seed.signals.websiteHint);
    if (hintDomain && hintDomain === domain) {
      score += 50;
      signals.push('website_hint_match');
    }
  }

  // --- Person identity (person mode) ---------------------------------------
  if (isPersonMode) {
    score += personScore;
    if (personNameFound) signals.push('person_name_on_page');
  }

  // --- Rejections / caps -----------------------------------------------------
  const threshold = acceptThreshold(seed.seedStrength);
  const brandEvident = brandMatch.matches || signals.includes('brand_text_on_page') || signals.includes('brand_token_on_page');

  if (!isPersonMode && !brandEvident && score < 40) {
    return { accepted: false, score: Math.min(score, 30), signals, reason: 'no brand evidence on domain or page' };
  }

  if (isPersonMode && !personNameFound && personScore < 35) {
    return { accepted: false, score: Math.min(score, 30), signals, reason: 'person name not found on page' };
  }

  if (isLocal && !(signals.includes('city_on_page') || signals.includes('state_on_page') || signals.includes('phone_hint_on_page'))) {
    // Local business without any geo co-evidence — cap below threshold.
    return { accepted: false, score: Math.min(score, threshold - 5), signals, reason: 'local business without geo co-evidence' };
  }

  // Common-word brand ("Honest", "United") — single token, not distinctive:
  // require industry OR geo language on the page, else it's likely the wrong
  // company with a lucky domain (united.com-airline lesson).
  if (isSingleCommonWordBrand(seed) && !(signals.includes('industry_language') || signals.includes('city_on_page') || signals.includes('state_on_page') || signals.includes('phone_hint_on_page'))) {
    return { accepted: false, score: Math.min(score, threshold - 5), signals, reason: 'common-word brand without industry/geo co-evidence' };
  }

  const accepted = score >= threshold;
  return {
    accepted,
    score,
    signals,
    reason: accepted
      ? `score ${score} ≥ threshold ${threshold}`
      : `score ${score} < threshold ${threshold}`,
  };
}

function brandIsSingleGenericToken(seed: NormalizedSeed): boolean {
  if (seed.brandTokens.length !== 1) return false;
  const t = seed.brandTokens[0] ?? '';
  return t.length <= 4;
}

function isSingleCommonWordBrand(seed: NormalizedSeed): boolean {
  if (seed.brandTokens.length !== 1) return false;
  const t = seed.brandTokens[0] ?? '';
  return COMMON_BRAND_WORDS.has(t) || t.length <= 4;
}

const PHONE_RE = /(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}/g;

/** Does any phone number found in `text` match the hint number? */
function pageHasPhone(text: string, hint: string): boolean {
  for (const m of text.matchAll(PHONE_RE)) {
    if (samePhone(m[0] ?? '', hint)) return true;
  }
  return false;
}

export function domainFromHint(hint: string): string | null {
  const clean = hint.trim().replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0] ?? '';
  return clean.length >= 4 ? clean.toLowerCase() : null;
}
