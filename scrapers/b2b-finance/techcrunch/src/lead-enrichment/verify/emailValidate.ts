/**
 * verify/emailValidate.ts — email hygiene.
 *
 * Hard rule: we never invent emails. Pattern-guessed addresses are only produced
 * when options.allowEmailPatternGuess is true, and always confidence "low".
 */
import { JUNK_EMAIL_LOCAL, DISPOSABLE_EMAIL_DOMAINS } from '../lists.js';
import { RawEmail } from '../types.js';

const SYNTAX_RE = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)*\.[a-zA-Z]{2,}$/;
const ROLE_LOCAL_RE =
  /^(info|contact|hello|support|sales|office|bookings|reservations|inquiries|enquiries|team|staff|admin|general|booking|reserve|management|care|help|service|services|hr|jobs|careers|media|press|events|billing|accounts|frontdesk|reception|guestservices)\b/i;

export interface EmailVerdict {
  valid: boolean;
  email: string | null;
  reason?: string;
}

/** Clean an address and check syntax. Returns null when hopeless. */
export function validateEmail(raw: string): EmailVerdict {
  let e = raw.trim();
  e = e.replace(/^mailto:/i, '');
  // Strip surrounding angle brackets / quotes.
  const angle = e.match(/<([^>]+)>/);
  if (angle && angle[1]) e = angle[1] as string;
  e = e.replace(/^["']|["']$/g, '').trim();
  if (e.length < 5 || e.length > 254) return { valid: false, email: null, reason: 'length' };
  if (!SYNTAX_RE.test(e)) return { valid: false, email: null, reason: 'syntax' };
  const [local, domain] = e.toLowerCase().split('@') as [string, string];
  if (!local || !domain) return { valid: false, email: null, reason: 'parts' };
  if (domain.length < 4 || !domain.includes('.')) return { valid: false, email: null, reason: 'domain' };
  if (JUNK_EMAIL_LOCAL.has(local)) return { valid: false, email: null, reason: 'junk local-part' };
  // Documentation/domain-example placeholders (user@domain.com, test@example.org…).
  if (/^(user|name|firstname|lastname|yourname|your[-_]?email|email|mail|address|test|sample|john\.?doe|jane\.?doe)$/i.test(local)) {
    return { valid: false, email: null, reason: 'placeholder local-part' };
  }
  if (/^(example|domain|email|test|foo|bar|mysite|yourdomain|site|website|web)\./i.test(domain)) {
    return { valid: false, email: null, reason: 'placeholder domain' };
  }
  if (/^(noreply|no-reply|donotreply|sentry|wixpress|wordpress|cloudflare|mailer-daemon)[0-9]*$/i.test(local)) {
    return { valid: false, email: null, reason: 'junk local-part' };
  }
  if (DISPOSABLE_EMAIL_DOMAINS.has(domain)) return { valid: false, email: null, reason: 'disposable domain' };
  return { valid: true, email: e, reason: undefined };
}

export type EmailType = 'generic' | 'person' | 'unknown';

export interface EmailClass {
  type: EmailType;
  junk: boolean;
}

/**
 * Classify as generic (info@/contact@…), person (local part matches the seed's
 * name tokens: first.last, f.last, firstlast), or unknown.
 */
export function classifyEmail(email: string, nameTokens: string[] = []): EmailClass {
  const [local] = email.toLowerCase().split('@') as [string];
  if (ROLE_LOCAL_RE.test(local)) return { type: 'generic', junk: false };

  const name = new Set(nameTokens.map((t) => t.toLowerCase()).filter((t) => t.length >= 3));
  if (name.size >= 2) {
    const parts = local.split(/[._-]+/).filter(Boolean);
    const names = Array.from(name);
    if (parts.length === 2) {
      const [a, b] = parts as [string, string];
      if (name.has(a) && name.has(b)) return { type: 'person', junk: false };
      if (b && name.has(b) && a && a.length >= 1 && a.length <= 2) {
        // first-initial.last (j.doe)
        if (names.some((f) => f.startsWith(a))) return { type: 'person', junk: false };
      }
    } else if (parts.length === 1) {
      const flat = parts[0] ?? '';
      if (flat.length >= 4) {
        for (const first of names) {
          for (const last of names) {
            if (first === last) continue;
            if (flat === `${first}${last}`) return { type: 'person', junk: false };
            if (flat === `${first[0]}${last}`) return { type: 'person', junk: false };
          }
        }
      }
    }
  }
  return { type: 'unknown', junk: false };
}

/**
 * Pattern-guessed emails (spec: only when allowEmailPatternGuess, always low).
 * jane@domain, jane.doe@domain, jdoe@domain, info@domain.
 */
export function guessPatternEmails(domain: string, person: { firstName: string | null; lastName: string | null }, pageUrl: string | null): RawEmail[] {
  const first = (person.firstName ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const last = (person.lastName ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const out: RawEmail[] = [];
  const push = (local: string, type: RawEmail['type']) => {
    const email = `${local}@${domain}`;
    const verdict = validateEmail(email);
    if (verdict.valid) {
      out.push({ value: verdict.email as string, type, confidence: 'low', source: 'pattern_guess', pageUrl });
    }
  };
  if (first && last) {
    push(`${first}.${last}`, 'person');
    push(`${first[0]}${last}`, 'person');
    push(`${first}${last}`, 'person');
    push(first, 'person');
  } else if (first) {
    push(first, 'person');
  }
  push('info', 'generic');
  push('contact', 'generic');
  return out;
}

/** Domain-level check: does this domain look like it can receive mail? Used only for pattern guesses. */
export function isLikelyMailDomain(domain: string): boolean {
  const d = domain.toLowerCase();
  if (d.length < 4) return false;
  if (/^(www\.)?(example|domain|email|test|foo|bar)\./i.test(d)) return false;
  return true;
}
