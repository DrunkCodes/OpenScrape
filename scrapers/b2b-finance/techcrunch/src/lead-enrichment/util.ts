/**
 * util.ts — small shared helpers used across strategies and the pipeline.
 */
import { createHash } from 'node:crypto';
import { KNOWN_TLDS } from './lists.js';

export function sha256(text: string): string {
  return createHash('sha256').update(text).digest('hex');
}

/** Best-effort fingerprint of the normalized identity signals. */
export function fingerprint(input: {
  person?: string | null;
  company?: string | null;
  location?: string | null;
  domainHint?: string | null;
  sourceUrl?: string | null;
  query?: string | null;
}): string {
  const parts = [
    input.person ?? '',
    input.company ?? '',
    input.location ?? '',
    input.domainHint ?? '',
    input.sourceUrl ?? '',
    input.query ?? '',
  ];
  return sha256(parts.join('|'));
}

/** Extract a lowercase hostname from any URL string (null on failure). */
export function extractDomain(url: string): string | null {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host.replace(/^www\./, '');
  } catch {
    return null;
  }
}

/**
 * The distinctive label of a domain: "www.acme.com" → "acme",
 * "acme.co.uk" → "acme", "acme.com" → "acme".
 */
export function domainLabel(domain: string): string {
  const d = domain.toLowerCase().replace(/^www\./, '');
  const parts = d.split('.').filter(Boolean);
  if (parts.length === 0) return '';
  const last = parts[parts.length - 1] ?? '';
  const secondLast = parts[parts.length - 2] ?? '';
  if (parts.length >= 3 && KNOWN_TLDS.has(last) && KNOWN_TLDS.has(secondLast)) {
    return parts[parts.length - 3] ?? '';
  }
  return secondLast;
}

/** Normalize a URL to https, lowercase host, keep path. */
export function normalizeUrl(url: string): string {
  try {
    const u = new URL(url.trim());
    u.protocol = u.protocol === 'http:' ? 'https:' : u.protocol;
    u.hash = '';
    return u.toString().replace(/\/$/, '');
  } catch {
    return url.trim();
  }
}

/** "Acme Roofing LLC" → "acme roofing llc" (also strips non-alnum). */
export function normText(s: string | null | undefined): string {
  return (s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Truncate text to n chars, preserving word boundaries. */
export function truncate(s: string, n: number): string {
  if (s.length <= n) return s;
  const cut = s.slice(0, n);
  const lastSpace = cut.lastIndexOf(' ');
  return `${cut.slice(0, lastSpace > 0 ? lastSpace : n)}…`;
}

/** Extract a text snippet around the first occurrence of `needle`. */
export function snippetAround(text: string, needle: string, radius = 140): string {
  const idx = text.toLowerCase().indexOf(needle.toLowerCase());
  if (idx < 0) return truncate(text, radius * 2);
  const from = Math.max(0, idx - radius);
  const to = Math.min(text.length, idx + needle.length + radius);
  return text.slice(from, to).replace(/\s+/g, ' ').trim();
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Rough but fast HTML → visible text (scripts/styles stripped). */
export function htmlText(html: string): string {
  const cleaned = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]+>/g, ' ');
  return cleaned.replace(/\s+/g, ' ').trim();
}

/** Extract the <title> text. */
export function htmlTitle(html: string): string | null {
  const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const t = m?.[1]?.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
  return t && t.length > 0 ? t : null;
}

/** Escape regex special chars. */
export function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

