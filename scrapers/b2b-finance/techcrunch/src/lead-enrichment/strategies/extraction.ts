/**
 * strategies/extraction.ts — shared HTML→contact extractor used by both the
 * source-page strategy and the website crawl. Pure functions over HTML strings.
 */
import { load } from 'cheerio';
import {
  CrawlContactExtract,
  ProfileCandidate,
  RawEmail,
  RawPhone,
  Socials,
} from '../types.js';
import { validateEmail, classifyEmail } from '../verify/emailValidate.js';
import { normalizePhone } from '../verify/phoneNormalize.js';
import { hasWord, isBlocklistedDomain } from '../verify/falsePositive.js';

const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)*\.[a-zA-Z]{2,}/g;

const PHONE_RES: RegExp[] = [
  /(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/g,
  /\b\d{3}[\s.-]\d{3}[\s.-]\d{4}\b/g,
];

const SOCIAL_RE: { platform: keyof Socials; re: RegExp }[] = [
  { platform: 'linkedin', re: /(?:https?:\/\/)?(?:www\.)?linkedin\.com\/(?:company|in|school|showcase)\/([a-zA-Z0-9\-]+)/gi },
  { platform: 'facebook', re: /(?:https?:\/\/)?(?:www\.)?facebook\.com\/(?!share|sharer|login|help|pages\/create|groups\/about|profile\.php|story|plugins|watch|meet|events\/|gaming|tr)([a-zA-Z0-9.\-]{3,})/gi },
  { platform: 'instagram', re: /(?:https?:\/\/)?(?:www\.)?instagram\.com\/(?!p\/|reel\/|explore|accounts|share|direct|stories)([a-zA-Z0-9_.\-]{3,})/gi },
  { platform: 'twitter', re: /(?:https?:\/\/)?(?:www\.)?(?:twitter\.com|x\.com)\/(?!search|home|login|share|hashtag|i\/|intent|explore)([a-zA-Z0-9_]{3,})/gi },
  { platform: 'youtube', re: /(?:https?:\/\/)?(?:www\.)?youtube\.com\/(?:c\/|channel\/|user\/|@)([a-zA-Z0-9_@\-]+)/gi },
  { platform: 'yelp', re: /(?:https?:\/\/)?(?:www\.)?yelp\.com\/biz\/([a-zA-Z0-9\-]+)/gi },
  { platform: 'tiktok', re: /(?:https?:\/\/)?(?:www\.)?tiktok\.com\/@([a-zA-Z0-9_.\-]+)/gi },
];

export function extractEmails(htmlOrText: string, nameTokens: string[], pageUrl: string | null, source: string): RawEmail[] {
  const seen = new Map<string, RawEmail>();
  for (const m of htmlOrText.matchAll(EMAIL_RE)) {
    const raw = m[0] ?? '';
    const verdict = validateEmail(raw);
    if (!verdict.valid || !verdict.email) continue;
    const cls = classifyEmail(verdict.email, nameTokens);
    const key = verdict.email.toLowerCase();
    const confidence: RawEmail['confidence'] = source === 'website_crawl' ? 'high' : 'medium';
    const existing = seen.get(key);
    if (!existing || confidence === 'high') {
      seen.set(key, {
        value: verdict.email,
        type: cls.type === 'unknown' ? 'unknown' : cls.type,
        confidence,
        source,
        pageUrl,
      });
    }
  }
  return Array.from(seen.values());
}

export function extractPhones(text: string, pageUrl: string | null, source: string): RawPhone[] {
  const seen = new Map<string, RawPhone>();
  for (const re of PHONE_RES) {
    for (const m of text.matchAll(re)) {
      const raw = m[0] ?? '';
      const norm = normalizePhone(raw);
      if (!norm || norm.canonical.length !== 10 && norm.canonical.length !== 11) continue;
      const key = norm.canonical;
      if (!seen.has(key)) {
        seen.set(key, {
          value: norm.value,
          type: norm.type,
          confidence: source === 'website_crawl' ? 'high' : 'medium',
          source,
          pageUrl,
        });
      }
    }
  }
  return Array.from(seen.values());
}

export function extractSocialUrls(text: string, source: string): ProfileCandidate[] {
  const out: ProfileCandidate[] = [];
  const seen = new Set<string>();
  for (const { platform, re } of SOCIAL_RE) {
    const g = new RegExp(re.source, 'gi');
    let m: RegExpExecArray | null;
    while ((m = g.exec(text)) !== null) {
      let url = m[0] ?? '';
      if (!/^https?:/i.test(url)) url = `https://${url}`;
      // normalize trailing slash
      url = url.replace(/\/+$/, '');
      // Handle-only profile paths: reject bare-TLD fragments (facebook.com/2008)
      const handle = m[1] ?? '';
      if (/^\d+(\.\d+)+$/.test(handle)) continue;
      if (seen.has(url)) continue;
      seen.add(url);
      out.push({ platform, url, source });
    }
  }
  return out;
}

/** Fetch-worthy contact/about/team links on a page (same origin only). */
export function contactPageLinks(html: string, origin: string): string[] {
  const $ = load(html);
  const out: string[] = [];
  const seen = new Set<string>();
  $('a[href]').each((_i, el) => {
    const href = $(el).attr('href') ?? '';
    if (!/contact|about|team|company|who-we-are|staff/i.test(href)) return;
    let url: URL;
    try {
      url = new URL(href, origin);
    } catch {
      return;
    }
    if (url.origin !== new URL(origin).origin) return;
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return;
    const path = url.pathname + url.search;
    if (path.length > 60) return;
    if (seen.has(path)) return;
    seen.add(path);
    out.push(url.toString());
  });
  return out.slice(0, 6);
}

interface JsonLdOrg {
  name: string | null;
  description: string | null;
  emails: string[];
  phones: string[];
  sameAs: string[];
  address: string | null;
}

export function extractJsonLd(html: string): JsonLdOrg {
  const $ = load(html);
  const org: JsonLdOrg = { name: null, description: null, emails: [], phones: [], sameAs: [], address: null };
  $('script[type="application/ld+json"]').each((_i, el) => {
    const raw = $(el).contents().text().trim();
    if (!raw) return;
    let data: unknown;
    try {
      data = JSON.parse(raw);
    } catch {
      return;
    }
    const visit = (node: unknown, depth: number): void => {
      if (!node || depth > 6) return;
      if (Array.isArray(node)) {
        for (const item of node) visit(item, depth + 1);
        return;
      }
      if (typeof node !== 'object') return;
      const rec = node as Record<string, unknown>;
      const type = Array.isArray(rec['@type']) ? (rec['@type'] as string[]).join(' ') : String(rec['@type'] ?? '');
      const isOrg = /Organization|LocalBusiness|Corporation|Company|Business/i.test(type);
      const isPerson = /Person/i.test(type) && !isOrg;
      if (isOrg || isPerson) {
        if (typeof rec.name === 'string' && rec.name && !org.name) org.name = rec.name;
        if (typeof rec.description === 'string' && rec.description && !org.description) org.description = rec.description;
        if (typeof rec.email === 'string') org.emails.push(rec.email);
        if (typeof rec.telephone === 'string') org.phones.push(rec.telephone);
        const sameAs = rec.sameAs;
        if (Array.isArray(sameAs)) {
          for (const s of sameAs) if (typeof s === 'string') org.sameAs.push(s);
        }
        const addr = rec.address;
        if (addr && typeof addr === 'object') {
          const a = addr as Record<string, unknown>;
          const street = typeof a.streetAddress === 'string' ? a.streetAddress : '';
          const city = typeof a.addressLocality === 'string' ? a.addressLocality : '';
          const region = typeof a.addressRegion === 'string' ? a.addressRegion : '';
          const zip = typeof a.postalCode === 'string' ? a.postalCode : '';
          if (street || city || region) org.address = [street, city, region, zip].filter(Boolean).join(', ');
        }
      }
      for (const key of Object.keys(rec)) {
        const v = rec[key];
        if (v && typeof v === 'object') visit(v, depth + 1);
      }
    };
    visit(data, 0);
  });
  return org;
}

/** Extract all outbound (non-social, non-asset) external domains from a page. */
export function externalDomains(html: string, origin: string): string[] {
  const $ = load(html);
  const out = new Set<string>();
  const originHost = new URL(origin).hostname.replace(/^www\./, '');
  $('a[href]').each((_i, el) => {
    const href = $(el).attr('href') ?? '';
    let host: string;
    try {
      host = new URL(href, origin).hostname.replace(/^www\./, '');
    } catch {
      return;
    }
    if (!host || host === originHost) return;
    if (host.includes('wixstatic') || host.includes('schema.org') || host.includes('w3.org') || host.includes('wordpress.com')) return;
    out.add(host);
  });
  return Array.from(out).filter((h) => !isBlocklistedDomain(h)).slice(0, 8);
}

/** Full-page contact extraction used by crawl + source page strategies. */
export function extractContacts(html: string, pageUrl: string, source: string, nameTokens: string[]): CrawlContactExtract {
  const $ = load(html);
  const bodyText = $('body').text().replace(/\s+/g, ' ').trim();
  const htmlText = html;
  const emails = extractEmails(htmlText, nameTokens, pageUrl, source);
  const phones = extractPhones(bodyText, pageUrl, source);
  const profiles = extractSocialUrls(htmlText, source);
  const jsonLd = extractJsonLd(htmlText);
  const addresses: string[] = [];
  if (jsonLd.address) addresses.push(jsonLd.address);
  return {
    emails,
    phones,
    profiles,
    addresses,
    orgName: jsonLd.name,
    orgDescription: jsonLd.description,
  };
}

/** Merge multi-page extractions, dedup by value, keep best confidence. */
export function mergeExtracts(extracts: CrawlContactExtract[]): CrawlContactExtract {
  const emails = new Map<string, RawEmail>();
  const phones = new Map<string, RawPhone>();
  const profiles = new Map<string, ProfileCandidate>();
  const addresses = new Set<string>();
  const confRank: Record<RawEmail['confidence'], number> = { high: 3, medium: 2, low: 1 };
  let orgName: string | null = null;
  let orgDescription: string | null = null;

  for (const ex of extracts) {
    for (const e of ex.emails) {
      const key = e.value.toLowerCase();
      const prev = emails.get(key);
      if (!prev || confRank[e.confidence] > confRank[prev.confidence]) emails.set(key, e);
    }
    for (const p of ex.phones) {
      const key = normalizePhone(p.value)?.canonical ?? p.value;
      const prev = phones.get(key);
      if (!prev || confRank[p.confidence] > confRank[prev.confidence]) phones.set(key, p);
    }
    for (const pr of ex.profiles) {
      if (!profiles.has(pr.url)) profiles.set(pr.url, pr);
    }
    for (const a of ex.addresses) if (a) addresses.add(a);
    orgName = orgName ?? ex.orgName;
    orgDescription = orgDescription ?? ex.orgDescription;
  }

  return {
    emails: Array.from(emails.values()),
    phones: Array.from(phones.values()),
    profiles: Array.from(profiles.values()),
    addresses: Array.from(addresses),
    orgName,
    orgDescription,
  };
}

/** Does the page text contain this person (for LinkedIn-style title checks)? */
export function containsPersonName(text: string, nameTokens: string[]): boolean {
  const full = nameTokens.filter((t) => t.length >= 3);
  return full.length >= 2 && full.every((t) => hasWord(text, t));
}
