/**
 * score.ts — confidence fusion. Pure function, unit-testable.
 *
 * identityMatch reflects how certain we are the website/profile is the right
 * entity; contactQuality reflects how good the harvested contacts are.
 * Precision-first: overall "high" requires strong identity AND good contacts.
 */
import { Confidence, ConfidenceReport, EmailContact, PhoneContact, Socials } from './types.js';

export function confRank(c: Confidence): number {
  return c === 'high' ? 3 : c === 'medium' ? 2 : 1;
}

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}

export interface ConfidenceArgs {
  identityScore: number;
  emails: EmailContact[];
  phones: PhoneContact[];
  socials: Socials;
}

export function computeConfidence(args: ConfidenceArgs): ConfidenceReport {
  const identityMatch = clamp01(args.identityScore / 100);

  const contacts = [...args.emails, ...args.phones].map((c) => confRank(c.confidence));
  let contactQuality = 0;
  if (contacts.length > 0) {
    contacts.sort((a, b) => b - a);
    const top = contacts.slice(0, 2);
    const scores = top.map((r) => (r === 3 ? 1 : r === 2 ? 0.6 : 0.25));
    contactQuality = scores.reduce((a, b) => a + b, 0) / scores.length;
  }
  const socialCount = Object.values(args.socials).filter(Boolean).length;
  if (socialCount > 0) contactQuality = Math.max(contactQuality, 0.3);

  let overall: Confidence = 'low';
  if (identityMatch >= 0.75 && contactQuality >= 0.5) overall = 'high';
  else if (identityMatch >= 0.55) overall = 'medium';

  const round2 = (n: number) => Math.round(n * 100) / 100;
  return { overall, identityMatch: round2(identityMatch), contactQuality: round2(contactQuality) };
}

/** Website confidence label from its verification score. */
export function websiteConfidenceFromScore(score: number): Confidence {
  if (score >= 75) return 'high';
  if (score >= 55) return 'medium';
  return 'low';
}
