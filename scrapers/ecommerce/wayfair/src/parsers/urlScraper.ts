import { parseProductDetailsPage } from './productDetails.js';
import { parseSearchResults } from './productSearch.js';
import { load } from 'cheerio';
import { extractSkuFromUrl } from '../utils/parsing.js';
import type { WayfairCountryCode } from '../types.js';

export function detectPageType(url: string): 'product' | 'search' | 'deals' | 'category' | 'unknown' {
  const u = url.toLowerCase();
  if (u.includes('/pdp/') || /\/[^/]+-w[0-9a-z]{6,10}\.html/.test(u)) return 'product';
  if (u.includes('keyword.php') || u.includes('/search') || u.includes('/sb0/')) return 'search';
  if (u.includes('daily-sales') || u.includes('/deals') || u.includes('sale')) return 'deals';
  if (u.includes('/cat/') || u.includes('/sb0/')) return 'category';
  return 'unknown';
}

export function detectAndParse(url: string, html: string, country: WayfairCountryCode = 'US') {
  const $ = load(html);
  const pageType = detectPageType(url);

  let data: any = {};

  if (pageType === 'product') {
    const sku = extractSkuFromUrl(url) || 'unknown';
    data = parseProductDetailsPage(html, $, sku, country);
  } else if (pageType === 'search' || pageType === 'category' || pageType === 'deals') {
    const results = parseSearchResults(html, $, country, url, 0);
    // Try to find next page link for caller to use
    const nextPageMatch = html.match(/curpage=(\d+)/gi) || [];
    const nextPage = nextPageMatch.length > 1 ? parseInt(nextPageMatch[nextPageMatch.length-1].match(/\d+/)?.[0] || '0') : null;
    data = { results, count: results.length, nextPage };
  } else {
    // Fallback: at least title and some prices
    data = {
      title: $('h1').first().text().trim() || null,
      url,
    };
  }

  return { pageType, data };
}

export function findNextPageUrl(currentUrl: string, html: string): string | null {
  // keyword.php style
  const curPageMatch = currentUrl.match(/curpage=(\d+)/i);
  const current = curPageMatch ? parseInt(curPageMatch[1]) : 1;
  if (html.includes(`curpage=${current + 1}`)) {
    return currentUrl.replace(/curpage=\d+/, `curpage=${current + 1}`);
  }
  // Generic next link
  const nextLink = html.match(/href="([^"]*(?:page|curpage|next)[^"]*?)"/i);
  if (nextLink) {
    const href = nextLink[1];
    if (href.startsWith('http')) return href;
    return new URL(href, currentUrl).toString();
  }
  return null;
}
