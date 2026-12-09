/**
 * Parsing utilities for reading data from Zillow HTML and JSON.
 */

import { isUsableEmail, normalizePhone, ZILLOW_SOCIAL_BLOCKLIST, cleanSocialUrl } from './websiteContact.js';

/**
 * Extract the ZPID (Zillow Property ID) from a URL or string.
 */
export function extractZpid(input: string): string | null {
  // Try to extract from URL pattern: /homedetails/123-Main-St-City-State-Zip/12345678_zpid/
  const urlMatch = input.match(/\/(\d{5,20})_zpid/);
  if (urlMatch) return urlMatch[1];

  // Try to extract from URL pattern: /homedetails/123-Main-St/12345678/
  const urlMatch2 = input.match(/\/homedetails\/[^/]+\/(\d{5,20})/);
  if (urlMatch2) return urlMatch2[1];

  // Try to extract from URL pattern: /homes/12345678_zpid/
  const urlMatch3 = input.match(/\/homes\/(\d{5,20})_zpid/);
  if (urlMatch3) return urlMatch3[1];

  // Try to extract from URL pattern: /homes/123-Main-St/12345678/
  const urlMatch4 = input.match(/\/homes\/[^/]+\/(\d{5,20})/);
  if (urlMatch4) return urlMatch4[1];

  // Try plain numeric ZPID
  if (/^\d{5,20}$/.test(input)) return input;

  return null;
}

/**
 * Extract agent ID from a Zillow agent URL.
 */
export function extractAgentId(input: string): string | null {
  // Pattern: /profile/Agent-Name/12345678
  const match = input.match(/\/profile\/[^/]+\/(\d{5,20})/);
  if (match) return match[1];

  // Pattern: /agent/12345678
  const match2 = input.match(/\/agent\/(\d{5,20})/);
  if (match2) return match2[1];

  // Plain numeric agent ID
  if (/^\d{5,20}$/.test(input)) return input;

  return null;
}

/**
 * Parse a price string into a number.
 */
export function parsePrice(text: string): number | null {
  if (!text) return null;
  
  // Remove currency symbols, commas, and whitespace
  const cleaned = text.replace(/[$€£¥,\s]/g, '');
  
  // Extract numeric value
  const match = cleaned.match(/([\d.]+)/);
  if (!match) return null;
  
  const num = parseFloat(match[1]);
  return isNaN(num) ? null : num;
}

/**
 * Parse a number from text.
 */
export function parseNumber(text: string): number | null {
  if (!text) return null;
  
  const cleaned = text.replace(/[,\s]/g, '');
  const match = cleaned.match(/([\d.]+)/);
  if (!match) return null;
  
  const num = parseFloat(match[1]);
  return isNaN(num) ? null : num;
}

/**
 * Clean and normalize text content.
 */
export function cleanText(text: string): string {
  return text
    .replace(/\s+/g, ' ')
    .replace(/\n+/g, ' ')
    .trim();
}

/**
 * Extract text from a Cheerio element.
 */
export function extractText($el: ReturnType<typeof import('cheerio').load> | null, selector: string): string | null {
  if (!$el) return null;
  const text = $el(selector).first().text().trim();
  return text || null;
}

/**
 * Extract attribute from a Cheerio element.
 */
export function extractAttr(
  $el: ReturnType<typeof import('cheerio').load> | null,
  selector: string,
  attr: string,
): string | null {
  if (!$el) return null;
  const value = $el(selector).first().attr(attr);
  return value || null;
}

/**
 * Extract JSON from a script tag.
 */
export function extractJsonFromScript(html: string, scriptId?: string): Record<string, unknown> | null {
  // Try to find script with specific ID
  const scriptRegex = scriptId
    ? new RegExp(`<script[^>]*id="${scriptId}"[^>]*>([\\s\\S]*?)</script>`, 'i')
    : /<script[^>]*id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/i;

  const match = html.match(scriptRegex);
  if (!match) return null;

  try {
    return JSON.parse(match[1]);
  } catch {
    return null;
  }
}

/**
 * Extract all matching URLs from text.
 */
export function extractUrls(text: string, pattern?: RegExp): string[] {
  const urlPattern = pattern || /https?:\/\/[^\s"'<>]+/g;
  const matches = text.match(urlPattern) || [];
  return [...new Set(matches)];
}

/**
 * Extract email addresses from text.
 * Applies the shared hygiene filter so junk/system addresses never reach output.
 */
export function extractEmails(text: string): string[] {
  const emailPattern = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
  const matches = text.match(emailPattern) || [];
  return [...new Set(matches)].filter((email) => isUsableEmail(email));
}

/**
 * Extract phone numbers from text.
 * Strict NANP extraction: 3-3-4 shapes with mandatory separators so numeric
 * IDs, Unix timestamps, and decimals from page markup never pass as phones.
 */
export function extractPhoneNumbers(text: string): string[] {
  const phonePatterns = [
    /\(\d{3}\)[-.\s]?\d{3}[-.\s]\d{4}/g,           // (512) 949-9364
    /(?:\+?1[-.\s])?\d{3}[-.\s]\d{3}[-.\s]\d{4}/g,  // 512-949-9364 / 512.949.9364
  ];

  const phones = new Set<string>();
  for (const pattern of phonePatterns) {
    for (const match of text.matchAll(pattern)) {
      const normalized = normalizePhone(match[0]);
      if (normalized) phones.add(normalized);
    }
  }

  return [...phones];
}

/**
 * Extract social media URLs from text.
 */
export function extractSocialMedia(text: string): Record<string, string | null> {
  const social: Record<string, string | null> = {
    facebook: null,
    twitter: null,
    linkedin: null,
    instagram: null,
    youtube: null,
    tiktok: null,
    pinterest: null,
  };

  const patterns: Record<string, RegExp> = {
    facebook: /https?:\/\/(?:www\.)?facebook\.com\/[^\s"'<>]+/i,
    twitter: /https?:\/\/(?:www\.)?(?:twitter|x)\.com\/[^\s"'<>]+/i,
    linkedin: /https?:\/\/(?:www\.)?linkedin\.com\/(?:in|company)\/[^\s"'<>]+/i,
    instagram: /https?:\/\/(?:www\.)?instagram\.com\/[^\s"'<>]+/i,
    youtube: /https?:\/\/(?:www\.)?youtube\.com\/(?:channel\/|user\/|c\/)?[^\s"'<>]+/i,
    tiktok: /https?:\/\/(?:www\.)?tiktok\.com\/@[^\s"'<>]+/i,
    pinterest: /https?:\/\/(?:www\.)?pinterest\.com\/[^\s"'<>]+/i,
  };

  for (const [platform, pattern] of Object.entries(patterns)) {
    const match = text.match(pattern);
    if (match && !ZILLOW_SOCIAL_BLOCKLIST.test(match[0])) {
      social[platform] = cleanSocialUrl(match[0]);
    }
  }

  return social;
}