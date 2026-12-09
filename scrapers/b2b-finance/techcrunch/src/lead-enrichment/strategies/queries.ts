/**
 * strategies/queries.ts — build 2–4 targeted SERP queries based on the mode,
 * seed strength, and depth. Precision-first: never a bare first name.
 */
import { NormalizedSeed } from '../types.js';

export function buildSearchQueries(seed: NormalizedSeed): string[] {
  const queries: string[] = [];
  const depth = seed.depth;
  const cap = depth === 'fast' ? 2 : depth === 'standard' ? 3 : 4;

  const company = seed.company.name ?? seed.brand;
  const city = seed.location.city ?? '';
  const state = seed.location.state ?? '';
  const geo = [city, state].filter(Boolean).join(' ');
  const person = seed.person;

  if (seed.mode === 'company' || seed.mode === 'business_local') {
    if (company) {
      if (geo) {
        queries.push(`"${company}" ${geo} (official OR website OR contact)`);
        if (queries.length < cap) queries.push(`"${company}" ${geo} (phone OR email OR "contact us")`);
      } else {
        // The bare brand query outperforms operator-heavy patterns for
        // obscure brands — keep it first and the contact-flavored variant second.
        queries.push(`${company} website`);
        if (queries.length < cap) queries.push(`"${company}" (official OR website OR contact)`);
      }
      if (queries.length < cap && city) {
        queries.push(`${company} ${city} website`);
      }
    }
  } else if (seed.mode === 'person') {
    const full = person.fullName ?? ([person.firstName, person.lastName].filter(Boolean).join(' ') || null);
    if (person.lastName && full) {
      queries.push(`"${full}" ${company ? `"${company}"` : ''} ${geo}`.replace(/\s+/g, ' ').trim());
      if (queries.length < cap) {
        const title = person.title ?? '';
        queries.push(`"${full}" ${city} ${title} (linkedin OR email)`.replace(/\s+/g, ' ').trim());
      }
      if (queries.length < cap && company) {
        queries.push(`"${full}" "${company}" ${city}`.replace(/\s+/g, ' ').trim());
      }
    } else {
      // Weak first-name-only: MUST be grounded in platform/listing context.
      const context = [seed.signals.listingTitle, seed.signals.sourcePlatform, ...(seed.signals.keywords ?? [])]
        .filter(Boolean)
        .join(' ');
      if (context && city) {
        queries.push(`"${person.firstName}" ${city} ${context}`.replace(/\s+/g, ' ').trim());
        if (queries.length < cap && company) {
          queries.push(`"${person.firstName}" "${company}" ${city}`.replace(/\s+/g, ' ').trim());
        }
      }
    }
  }

  // Fall back to a plain brand query when nothing else was built.
  if (queries.length === 0 && company) {
    queries.push(`"${company}"`);
  }
  if (queries.length === 0 && seed.brand) {
    queries.push(`"${seed.brand}" ${geo}`.trim());
  }

  return [...new Set(queries)].slice(0, cap).filter((q) => q.length > 4);
}
