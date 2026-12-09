/**
 * strategies/inlineExtract.ts — Stage 1 instant win: pull contacts/domains that
 * are literally inside the seed text (description, listing title, hints).
 * Zero HTTP. Everything emitted here is source-provided, so confidence is
 * at least "medium" — but still verified downstream where possible.
 */
import { DomainCandidate, ProfileCandidate, RawEmail, RawPhone, NormalizedSeed } from '../types.js';
import { validateEmail, classifyEmail } from '../verify/emailValidate.js';
import { normalizePhone } from '../verify/phoneNormalize.js';
import { extractSocialUrls } from './extraction.js';
import { extractDomain } from '../util.js';

const DOMAIN_RE = /\b(?:https?:\/\/)?(?:www\.)?([a-z0-9-]+(?:\.[a-z0-9-]+)+\.(?:com|net|org|io|co|us|info|biz|me|dev|app|online|site|store|shop|agency|law|llc|tech|solutions|services))\b/gi;

export interface InlineResult {
  emails: RawEmail[];
  phones: RawPhone[];
  domains: DomainCandidate[];
  profiles: ProfileCandidate[];
}

export function inlineExtract(seed: NormalizedSeed): InlineResult {
  const emails: RawEmail[] = [];
  const phones: RawPhone[] = [];
  const domains: DomainCandidate[] = [];
  const profiles: ProfileCandidate[] = [];
  const seenEmails = new Set<string>();
  const seenDomains = new Set<string>();

  const pushEmail = (raw: string, hint: boolean) => {
    const verdict = validateEmail(raw);
    if (!verdict.valid || !verdict.email) return;
    const key = verdict.email.toLowerCase();
    if (seenEmails.has(key)) return;
    seenEmails.add(key);
    const cls = classifyEmail(verdict.email, seed.person.nameTokens);
    emails.push({
      value: verdict.email,
      type: cls.type === 'unknown' ? 'unknown' : cls.type,
      confidence: hint ? 'medium' : 'medium',
      source: 'inline',
    });
  };

  // emailHint from person seed (most trusted inline signal).
  if (seed.person.emailHint) pushEmail(seed.person.emailHint, true);

  const text = seed.signals.allText;
  for (const m of text.matchAll(EMAIL_PATTERN)) {
    pushEmail(m[0] ?? '', false);
  }

  // Phones from text + phoneHint.
  const seenPhones = new Set<string>();
  const pushPhone = (raw: string) => {
    const norm = normalizePhone(raw);
    if (!norm) return;
    if (norm.canonical.length !== 10 && norm.canonical.length !== 11) return;
    if (seenPhones.has(norm.canonical)) return;
    seenPhones.add(norm.canonical);
    phones.push({ value: norm.value, type: norm.type, confidence: 'medium', source: 'inline' });
  };
  if (seed.signals.phoneHint) pushPhone(seed.signals.phoneHint);
  for (const m of text.matchAll(PHONE_PATTERN)) {
    pushPhone(m[0] ?? '');
  }

  // Domains from text + websiteHint.
  const pushDomain = (raw: string, source: string) => {
    const domain = extractDomain(raw.startsWith('http') ? raw : `https://${raw}`);
    if (!domain) return;
    if (seenDomains.has(domain)) return;
    seenDomains.add(domain);
    domains.push({
      domain,
      url: `https://www.${domain}`,
      source,
      quickScore: source === 'website_hint' ? 60 : 20,
    });
  };
  if (seed.signals.websiteHint) pushDomain(seed.signals.websiteHint, 'website_hint');
  for (const m of text.matchAll(DOMAIN_RE)) {
    pushDomain(m[0] ?? '', 'inline');
  }

  // Social profiles from socialHints + text.
  for (const hint of seed.signals.socialHints) {
    for (const p of extractSocialUrls(hint, 'inline')) profiles.push(p);
  }
  for (const p of extractSocialUrls(text, 'inline')) profiles.push(p);
  const seenProfiles = new Set<string>();
  const uniqueProfiles = profiles.filter((p) => (seenProfiles.has(p.url) ? false : (seenProfiles.add(p.url), true)));

  return { emails, phones, domains, profiles: uniqueProfiles };
}

const EMAIL_PATTERN = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)*\.[a-zA-Z]{2,}/g;
const PHONE_PATTERN = /(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/g;
