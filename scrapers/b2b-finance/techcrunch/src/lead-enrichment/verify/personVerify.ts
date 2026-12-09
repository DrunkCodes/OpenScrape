/**
 * verify/personVerify.ts — is this person actually on this page?
 *
 * Hard rule from the brief: first-name-only hits are almost never enough.
 * Full name (or a first-name hit backed by company + geo co-evidence) required.
 */
import { NormalizedSeed } from '../types.js';
import { hasWord } from './falsePositive.js';

export interface PersonVerdict {
  score: number;
  nameFound: boolean;
  signals: string[];
}

/**
 * Judge person-presence on a page. `text` should be normalized lowercase,
 * `title` used for the LinkedIn-headline style match.
 */
export function verifyPersonOnText(pageText: string, pageTitle: string | null, seed: NormalizedSeed): PersonVerdict {
  const text = pageText.toLowerCase();
  const title = (pageTitle ?? '').toLowerCase();
  const person = seed.person;
  const first = (person.firstName ?? '').toLowerCase().replace(/[^a-z]/g, '');
  const last = (person.lastName ?? '').toLowerCase().replace(/[^a-z]/g, '');
  const signals: string[] = [];
  let score = 0;
  let nameFound = false;

  const fullName = person.fullName?.toLowerCase().replace(/[^a-z]+/g, ' ') ?? '';

  // Full name phrase (fuzzy: all tokens in order).
  if (fullName.length >= 5) {
    const phrase = fullName.trim();
    const ok = hasWord(text, phrase) || hasWord(title, phrase);
    if (ok) {
      score += 55;
      nameFound = true;
      signals.push('full_name_on_page');
    }
  }

  // First + last both present as whole words.
  if (!nameFound && first.length >= 2 && last.length >= 2) {
    if (hasWord(text, first) && hasWord(text, last)) {
      score += 50;
      nameFound = true;
      signals.push('first_and_last_name_on_page');
    }
  }

  // Weak seed: first name only. Never enough alone.
  const firstPresent = first.length >= 2 && (hasWord(text, first) || hasWord(title, first));
  let companyCo = false;
  let geoCo = false;

  const companyTokens = seed.company.name
    ? seed.company.name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').split(' ').filter((t) => t.length >= 4)
    : seed.brandTokens.filter((t) => t.length >= 4);
  if (companyTokens.length > 0) {
    companyCo = companyTokens.some((t) => hasWord(text, t) || hasWord(title, t));
    if (companyCo && firstPresent) {
      score += 20;
      signals.push('first_name+company_cooccurrence');
    }
  }

  if (seed.location.city && hasWord(text, seed.location.city)) {
    geoCo = true;
    if (firstPresent) {
      score += 10;
      signals.push('first_name+city');
    }
  }

  // Title / role word on page.
  if (person.title) {
    const role = person.title.toLowerCase();
    if (hasWord(text, role) || hasWord(title, role)) {
      score += 10;
      signals.push('title_on_page');
    }
  }

  if (firstPresent && !nameFound && !companyCo && !geoCo) {
    score = Math.min(score, 8);
    signals.push('first_name_only_weak');
  }

  // Person title with last name only? Not enough — needs full name.
  return { score, nameFound, signals };
}
