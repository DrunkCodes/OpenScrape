import type { CheerioAPI } from 'cheerio';
import { getMarketplace } from '../config/countries.js';
import {
  cleanText,
  extractPdpPathFromHtml,
  extractSkuFromUrl,
  isBadgeTitle,
  parsePrice,
  parseRating,
  titleFromPdpUrl,
  tryExtractEmbeddedJson,
} from '../utils/parsing.js';
import type { SearchRecord } from '../types.js';

export function buildSearchUrl(keyword: string, _country: string = 'US', page = 1): string {
  const trimmed = keyword.trim();
  return `https://www.wayfair.com/keyword.php?keyword=${encodeURIComponent(trimmed)}&curpage=${page}`;
}

function parseReviewCountFromCard(text: string): number | null {
  const patterns = [
    /(\d[\d,]*)\s*(?:total\s*)?(?:reviews?|votes)\b/i,
    /(?:reviews?|votes)\s*[:(]?\s*(\d[\d,]*)/i,
    /Rated\s+[\d.]+\s*out of 5[^0-9]{0,20}(\d[\d,]*)/i,
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m) {
      const v = parseInt(m[1].replace(/,/g, ''), 10);
      if (Number.isFinite(v) && v >= 0 && v < 500_000) return v;
    }
  }
  return null;
}

function parseRatingFromCard(text: string): number | null {
  const m = text.match(/([\d.]+)\s*out of\s*5/i) || text.match(/Rated\s+([\d.]+)/i);
  if (m) {
    const v = parseFloat(m[1]);
    if (Number.isFinite(v) && v > 0 && v <= 5) return Math.round(v * 100) / 100;
  }
  return parseRating(text);
}

function pickTitle($: CheerioAPI, link: ReturnType<CheerioAPI>, card: ReturnType<CheerioAPI>, url: string): string | null {
  const candidates: (string | null | undefined)[] = [];

  card.find('[data-test-id*="ProductName"], [data-test-id*="product-name"], [data-enzyme-id*="ProductName"]').each((_, el) => {
    candidates.push(cleanText($(el).text()));
  });

  card.find('h2, h3, [class*="ProductName"], [class*="product-name"]').each((_, el) => {
    candidates.push(cleanText($(el).text()));
  });

  const imgAlt = cleanText(card.find('img[alt]').first().attr('alt'));
  if (imgAlt && imgAlt.length > 12) candidates.push(imgAlt);

  candidates.push(cleanText(link.attr('aria-label')));
  candidates.push(cleanText(link.text()));
  candidates.push(titleFromPdpUrl(url));

  for (const c of candidates) {
    if (c && !isBadgeTitle(c) && c.length > 8) return c;
  }
  for (const c of candidates) {
    if (c && !isBadgeTitle(c)) return c;
  }
  return titleFromPdpUrl(url);
}

function parsePricesFromCard(cardText: string): { price: number | null; wasPrice: number | null } {
  const prices = (cardText.match(/\$[\d,]+\.?\d*/g) || [])
    .map(p => parsePrice(p))
    .filter((p): p is number => p != null && p > 0);

  if (!prices.length) return { price: null, wasPrice: null };

  const unique = [...new Set(prices)].sort((a, b) => a - b);
  const price = unique[0];
  const wasPrice = unique.length > 1 ? unique[unique.length - 1] : null;
  return { price, wasPrice: wasPrice && wasPrice > price ? wasPrice : null };
}

function pushResult(
  results: Omit<SearchRecord, 'featureType' | 'scrapedAt'>[],
  seen: Set<string>,
  country: string,
  marketplace: ReturnType<typeof getMarketplace>,
  url: string,
  partial: Partial<Omit<SearchRecord, 'featureType' | 'scrapedAt' | 'country' | 'url' | 'sku' | 'position'>>,
  startPosition: number,
) {
  const sku = extractSkuFromUrl(url);
  if (!sku || seen.has(sku)) return;
  seen.add(sku);

  const { price = null, wasPrice = null, title = null, brand = null, rating = null, reviewCount = null,
    primaryImageUrl = null, isWayfairVerified = null, shippingInfo = null } = partial;

  const discountPercent = wasPrice && price ? Math.round(((wasPrice - price) / wasPrice) * 100) : null;

  results.push({
    country: country as any,
    url,
    sku,
    title,
    brand,
    price,
    wasPrice,
    discountPercent,
    currency: marketplace.currency,
    rating,
    reviewCount,
    isWayfairVerified,
    primaryImageUrl,
    position: startPosition + results.length + 1,
    shippingInfo,
  });
}

function parseEmbeddedSearchProducts(
  html: string,
  country: string,
  marketplace: ReturnType<typeof getMarketplace>,
  seen: Set<string>,
  startPosition: number,
): Omit<SearchRecord, 'featureType' | 'scrapedAt'>[] {
  const results: Omit<SearchRecord, 'featureType' | 'scrapedAt'>[] = [];
  const embedded = tryExtractEmbeddedJson(html);
  if (!embedded) return results;

  const walk = (node: any) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }

    const url = node.url || node.productUrl || node.pdpUrl || node.link;
    const sku = node.sku || node.displaySku || (typeof url === 'string' ? extractSkuFromUrl(url) : null);
    if (sku && (url || node.name || node.title)) {
      const fullUrl = typeof url === 'string'
        ? (url.startsWith('http') ? url.split('?')[0] : `https://${marketplace.domain}${url.split('?')[0]}`)
        : `https://${marketplace.domain}/furniture/pdp/placeholder-${String(sku).toLowerCase()}.html`;

      if (extractSkuFromUrl(fullUrl)) {
        pushResult(results, seen, country, marketplace, fullUrl, {
          title: cleanText(node.name || node.title || node.productName) || titleFromPdpUrl(fullUrl),
          brand: cleanText(node.manufacturer?.name || node.brand?.name || node.brand),
          price: parsePrice(String(node.salePrice ?? node.price ?? node.listPrice ?? '')),
          wasPrice: parsePrice(String(node.listPrice ?? node.wasPrice ?? '')),
          rating: parseRating(String(node.averageRating ?? node.rating ?? '')),
          reviewCount: node.reviewCount ?? node.numReviews ?? null,
          primaryImageUrl: node.imageUrl || node.image?.url || null,
          isWayfairVerified: node.isWayfairVerified ?? null,
        }, startPosition);
      }
    }

    Object.values(node).forEach(walk);
  };

  walk(embedded);
  return results;
}

export function parseSearchResults(
  html: string,
  $: CheerioAPI,
  country: string,
  _url: string,
  startPosition = 0,
): Omit<SearchRecord, 'featureType' | 'scrapedAt'>[] {
  const marketplace = getMarketplace(country as any);
  const results: Omit<SearchRecord, 'featureType' | 'scrapedAt'>[] = [];
  const seen = new Set<string>();

  // Bonus: structured data when present
  for (const r of parseEmbeddedSearchProducts(html, country, marketplace, seen, startPosition)) {
    results.push(r);
  }

  $('a[href*="/pdp/"]').each((_, el) => {
    const href = $(el).attr('href') || '';
    if (!href.includes('/pdp/')) return;

    const fullUrl = href.startsWith('http')
      ? href.split('?')[0]
      : `https://${marketplace.domain}${href.split('?')[0]}`;

    const sku = extractSkuFromUrl(fullUrl);
    if (!sku || seen.has(sku)) return;

    const card = $(el).closest('[data-test-id*="ProductCard"], [class*="ProductCard"], li, article, div').first();
    const cardRoot = card.length ? card : $(el).parent();

    const title = pickTitle($, $(el), cardRoot, fullUrl);
    const cardText = cardRoot.text();
    const { price, wasPrice } = parsePricesFromCard(cardText);
    const rating = parseRatingFromCard(cardText);
    const reviewCount = parseReviewCountFromCard(cardText);

    const imgEl = cardRoot.find('img').filter((__, img) => {
      const s = $(img).attr('src') || $(img).attr('data-src') || '';
      return s.includes('wfcdn.com/im/') && !/resize-h(1[0-9]|[2-5][0-9])-w|swatch|icon|thumb/i.test(s);
    }).first();

    let primaryImageUrl = imgEl.length ? (imgEl.attr('src') || imgEl.attr('data-src')) : null;
    if (primaryImageUrl?.startsWith('//')) primaryImageUrl = 'https:' + primaryImageUrl;
    if (primaryImageUrl) primaryImageUrl = primaryImageUrl.split(/[?#]/)[0];

    const brand = cleanText(
      cardRoot.find('a[href*="/brand/"], [data-test-id*="brand"], [class*="brand"]').first().text(),
    );

    pushResult(results, seen, country, marketplace, fullUrl, {
      title,
      brand,
      price,
      wasPrice,
      rating,
      reviewCount,
      primaryImageUrl,
      isWayfairVerified: /Wayfair Verified/i.test(cardText) || null,
      shippingInfo: /FREE (Delivery|Shipping|Fast Delivery)/i.test(cardText) ? 'Free shipping' : null,
    }, startPosition);
  });

  // Fallback: extract full PDP paths from raw HTML when card parsing yields few results
  if (results.length < 3) {
    for (const path of extractPdpPathFromHtml(html)) {
      const fullUrl = `https://${marketplace.domain}${path.split('?')[0]}`;
      pushResult(results, seen, country, marketplace, fullUrl, {
        title: titleFromPdpUrl(fullUrl),
      }, startPosition);
    }
  }

  return results;
}

export function hasNextPage(html: string, currentPage: number): boolean {
  return new RegExp(`curpage=${currentPage + 1}`, 'i').test(html) ||
         /Next|next page|»/i.test(html);
}
