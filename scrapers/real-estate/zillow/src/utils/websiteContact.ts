/**
 * Website contact extraction utility.
 * Scrapes agent/brokerage websites for emails, phones, social media, and other contact info.
 * Inspired by the Google Maps scraper's email.ts but enhanced for real estate.
 */

// ---------------------------------------------------------------------------
// Email extraction
// ---------------------------------------------------------------------------

const EMAIL_REGEX = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;

const BLOCKED_EMAIL_DOMAINS = [
  'example.com', 'domain.com', 'yourdomain.com',
  'sentry.io', 'wixpress.com', 'schema.org',
  'google.com', 'googleusercontent.com', 'gstatic.com',
  'facebook.com', 'instagram.com', 'twitter.com', 'x.com',
  'youtube.com', 'tiktok.com', 'pinterest.com', 'linkedin.com',
  'zillow.com', 'trulia.com', 'hotpads.com',
  'squarespace.com', 'wix.com', 'weebly.com',
  'godaddy.com', 'mailchimp.com', 'sendgrid.net',
  'cloudflare.com', 'akamaihub.com',
  'protection.outlook.com', 'delineasystems.com',
];

const BLOCKED_EMAIL_LOCAL_PARTS = [
  'noreply', 'no-reply', 'donotreply', 'mailer-daemon',
  'postmaster', 'user', 'username', 'youremail', 'email',
  'name', 'test', 'admin', 'info', 'support', 'help',
  'feedback', 'abuse', 'billing', 'privacy',
];

/**
 * Normalize a URL to a proper absolute URL.
 */
export function normalizeWebsiteUrl(rawUrl: string | null | undefined): string | null {
  if (!rawUrl?.trim()) return null;
  let url = rawUrl.trim();

  if (url.startsWith('/url?q=')) {
    try {
      const parsed = new URL(`https://www.google.com${url}`);
      const target = parsed.searchParams.get('q');
      if (target) url = target;
    } catch {
      return null;
    }
  }

  if (url.startsWith('/')) url = `https://www.zillow.com${url}`;
  if (!/^https?:\/\//i.test(url)) url = `https://${url}`;

  try {
    const parsed = new URL(url);
    if (parsed.hostname.includes('google.') || parsed.hostname.includes('goo.gl')) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/** Shared email hygiene: drops junk/system addresses and known non-contact domains. */
export function isUsableEmail(email: string): boolean {
  const lower = email.trim().toLowerCase();
  const [local, domain] = lower.split('@');
  if (!local || !domain) return false;
  if (BLOCKED_EMAIL_LOCAL_PARTS.some((p) => local.includes(p))) return false;
  if (BLOCKED_EMAIL_DOMAINS.some((d) => domain.endsWith(d))) return false;
  if (/\.(png|jpg|jpeg|webp|gif|svg)$/i.test(lower)) return false;
  return true;
}

/**
 * Extract all valid emails from HTML.
 */
export function extractEmailsFromHtml(html: string): string[] {
  const found = new Set<string>();

  // Priority 1: mailto: links
  for (const match of html.matchAll(/href=["']mailto:([^"'?]+)/gi)) {
    const email = decodeURIComponent(match[1]).trim().toLowerCase();
    if (isUsableEmail(email)) found.add(email);
  }

  // Priority 2: emails in text
  for (const match of html.matchAll(EMAIL_REGEX)) {
    const email = match[0].trim().toLowerCase();
    if (isUsableEmail(email)) found.add(email);
  }

  return [...found];
}

// ---------------------------------------------------------------------------
// Phone extraction
// ---------------------------------------------------------------------------

/** Core NANP check on a 10-digit string: area code + exchange must start 2-9. */
function isValidNanp(ten: string): boolean {
  if (!/^[2-9]\d{2}[2-9]\d{6}$/.test(ten)) return false;
  // Reject placeholder numbers (all repeated digits)
  if (/^(\d)\1{9}$/.test(ten)) return false;
  return true;
}

/** Reduce a raw candidate to its 10-digit NANP body (accepts a leading 1/+1), or null. */
function toNanpDigits(raw: string): string | null {
  const digits = raw.replace(/[^\d]/g, '');
  const ten = digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits;
  return ten.length === 10 ? ten : null;
}

/**
 * Phone shapes for free text. Group separators are MANDATORY so numeric IDs,
 * Unix timestamps, and decimals embedded in pages ("2147483641", "1790178598",
 * "418253.1513") can never match.
 */
const PHONE_TEXT_PATTERNS = [
  /\(\d{3}\)[-.\s]?\d{3}[-.\s]\d{4}/g,           // (512) 949-9364 / (512)949-9364
  /(?:\+?1[-.\s])?\d{3}[-.\s]\d{3}[-.\s]\d{4}/g,  // 512-949-9364 / 512.949.9364 / 1 512 949 9364
];

/**
 * Normalize any phone candidate to "(512) 949-9364".
 * Returns null for anything that is not a real NANP number.
 */
export function normalizePhone(raw: string): string | null {
  const ten = toNanpDigits(raw);
  if (!ten || !isValidNanp(ten)) return null;
  return `(${ten.slice(0, 3)}) ${ten.slice(3, 6)}-${ten.slice(6)}`;
}

/**
 * Extract phone numbers from HTML, preferentially from tel: links.
 * tel: links are explicit context, so continuous digits are accepted there;
 * free-text matches must use separated 3-3-4 shapes and pass NANP validation.
 */
export function extractPhonesFromHtml(html: string): string[] {
  const found = new Set<string>();

  // Priority 1: tel: links (most reliable)
  for (const match of html.matchAll(/href=["']tel:([^"'?]+)/gi)) {
    const normalized = normalizePhone(decodeURIComponent(match[1]));
    if (normalized) found.add(normalized);
  }

  // Priority 2: phone shapes in text (separators required)
  for (const pattern of PHONE_TEXT_PATTERNS) {
    for (const match of html.matchAll(pattern)) {
      const normalized = normalizePhone(match[0]);
      if (normalized) found.add(normalized);
    }
  }

  // Cap at 5 phone numbers to avoid junk
  return [...found].slice(0, 5);
}

/**
 * Zillow's own social accounts leak into page text (footer links). They are
 * never the agent's contact, so they are filtered out wherever socials are
 * scraped from a Zillow page.
 */
export const ZILLOW_SOCIAL_BLOCKLIST = new RegExp(
  [
    '\\/(?:www\\.)?(?:facebook|instagram|pinterest|youtube|twitter|x)\\.com\\/@?zillow\\b',
    '\\/(?:www\\.)?tiktok\\.com\\/@zillow\\b',
    'linkedin\\.com\\/(?:company|in)\\/zillow\\b',
  ].join('|'),
  'i',
);

/** Strip HTML/JSON artifacts (quotes, backslashes, trailing parens) from a captured social URL. */
export function cleanSocialUrl(url: string): string {
  return url.replace(/[\\"'<>)]+$/, '').replace(/\)$/, '');
}

// ---------------------------------------------------------------------------
// Social media extraction
// ---------------------------------------------------------------------------

const SOCIAL_PATTERNS: Record<string, RegExp> = {
  facebook: /https?:\/\/(?:www\.)?facebook\.com\/[^"'\s<>]+/i,
  twitter: /https?:\/\/(?:www\.)?(?:twitter|x)\.com\/[^"'\s<>]+/i,
  linkedin: /https?:\/\/(?:www\.)?linkedin\.com\/(?:in|company)\/[^"'\s<>]+/i,
  instagram: /https?:\/\/(?:www\.)?instagram\.com\/[^"'\s<>]+/i,
  youtube: /https?:\/\/(?:www\.)?youtube\.com\/(?:channel\/|user\/|c\/|@)?[^"'\s<>]+/i,
  tiktok: /https?:\/\/(?:www\.)?tiktok\.com\/@[^"'\s<>]+/i,
  pinterest: /https?:\/\/(?:www\.)?pinterest\.com\/[^"'\s<>]+/i,
};

/**
 * Extract social media URLs from HTML.
 */
export function extractSocialMediaFromHtml(html: string): Record<string, string | null> {
  const socials: Record<string, string | null> = {
    facebook: null, twitter: null, linkedin: null,
    instagram: null, youtube: null, tiktok: null, pinterest: null,
  };

  for (const [platform, pattern] of Object.entries(SOCIAL_PATTERNS)) {
    const match = html.match(pattern);
    if (match && !ZILLOW_SOCIAL_BLOCKLIST.test(match[0])) {
      socials[platform] = cleanSocialUrl(match[0]);
    }
  }

  return socials;
}

// ---------------------------------------------------------------------------
// Address extraction (from contact pages)
// ---------------------------------------------------------------------------

/**
 * Extract physical addresses from HTML.
 */
export function extractAddressesFromHtml(html: string): string[] {
  const found = new Set<string>();

  // Look for schema.org addresses
  const schemaMatch = html.match(/"streetAddress"\s*:\s*"([^"]+)"/);
  const cityMatch = html.match(/"addressLocality"\s*:\s*"([^"]+)"/);
  const stateMatch = html.match(/"addressRegion"\s*:\s*"([^"]+)"/);
  const zipMatch = html.match(/"postalCode"\s*:\s*"([^"]+)"/);

  if (schemaMatch) {
    const parts = [schemaMatch[1], cityMatch?.[1], stateMatch?.[1], zipMatch?.[1]].filter(Boolean);
    if (parts.length >= 3) found.add(parts.join(', '));
  }

  // Look for common address patterns in text
  const addrPattern = /\d{1,5}\s+[\w\s.]+(?:St(?:reet)?|Ave(?:nue)?|Blvd|Boulevard|Dr(?:ive)?|Rd|Road|Way|Ln|Lane|Ct|Court|Pl(?:ace)?|Pkwy|Parkway)[.,\s]+[\w\s]+,?\s*[A-Z]{2}\s+\d{5}/gi;
  for (const match of html.matchAll(addrPattern)) {
    found.add(match[0].trim());
  }

  return [...found];
}

// ---------------------------------------------------------------------------
// Full contact extraction from HTML
// ---------------------------------------------------------------------------

export interface WebsiteContactResult {
  emails: string[];
  phones: string[];
  socialMedia: Record<string, string | null>;
  addresses: string[];
}

/**
 * Extract all contact info from a single HTML page.
 */
export function extractContactsFromHtml(html: string): WebsiteContactResult {
  return {
    emails: extractEmailsFromHtml(html),
    phones: extractPhonesFromHtml(html),
    socialMedia: extractSocialMediaFromHtml(html),
    addresses: extractAddressesFromHtml(html),
  };
}

/**
 * Merge contacts from multiple sources (deduplicates).
 */
export function mergeContacts(...sources: WebsiteContactResult[]): WebsiteContactResult {
  const emails = new Set<string>();
  const phones = new Set<string>();
  const addresses = new Set<string>();
  const socials: Record<string, string | null> = {
    facebook: null, twitter: null, linkedin: null,
    instagram: null, youtube: null, tiktok: null, pinterest: null,
  };

  for (const src of sources) {
    for (const e of src.emails) emails.add(e);
    for (const p of src.phones) phones.add(p);
    for (const a of src.addresses) addresses.add(a);
    for (const [k, v] of Object.entries(src.socialMedia)) {
      if (v && !socials[k]) socials[k] = v;
    }
  }

  return {
    emails: [...emails],
    phones: [...phones],
    socialMedia: socials,
    addresses: [...addresses],
  };
}
