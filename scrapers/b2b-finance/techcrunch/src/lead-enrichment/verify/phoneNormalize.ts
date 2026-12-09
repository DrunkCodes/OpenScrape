/**
 * verify/phoneNormalize.ts — normalize raw phone strings for display and for
 * hint-matching (phoneHint on page). US-centric with an E.164-ish fallback.
 */
export interface PhoneNormalized {
  value: string;
  type: 'main' | 'mobile' | 'fax' | 'unknown';
  /** Canonical comparable form, e.g. "5125550100". */
  canonical: string;
}

/** Extract digits (+ prefix flag) from any phone-ish string. */
export function extractDigits(raw: string): { digits: string; international: boolean } {
  const trimmed = raw.trim();
  const international = trimmed.startsWith('+') || /^011\s*\d/.test(trimmed);
  const digits = trimmed.replace(/\D/g, '');
  return { digits, international };
}

/** Best-effort normalization. Returns null for clearly-not-phone strings. */
export function normalizePhone(raw: string): PhoneNormalized | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  if (!/[\d]/.test(trimmed)) return null;
  // Strip keyword words (fax/mobile/ext…) before validating the charset.
  const cleaned = trimmed.replace(/\b(?:fax|facsimile|mobile|cell|phone|tel|telephone|extension|ext|direct|office|main)\b/gi, ' ');
  if (!/^\+?[0-9()\s.\-–—]+$/.test(cleaned)) return null;

  const { digits, international } = extractDigits(cleaned);
  if (digits.length < 7) return null;
  if (digits.length > 15) return null;

  const type = /fax|facsimile/i.test(trimmed) ? 'fax' : /mobile|cell/i.test(trimmed) ? 'mobile' : 'main';

  let canonical = digits;
  let value: string;
  if (digits.length === 10 && !international) {
    value = `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
  } else if (digits.length === 11 && digits.startsWith('1')) {
    const d = digits.slice(1);
    value = `+1 (${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
    canonical = d;
  } else if (international) {
    value = `+${digits}`;
  } else {
    value = trimmed;
  }
  return { value, type, canonical };
}

/** Same-number check used to match a phoneHint against page text. */
export function samePhone(a: string, b: string): boolean {
  const na = normalizePhone(a);
  const nb = normalizePhone(b);
  if (!na || !nb) return false;
  return na.canonical === nb.canonical;
}
