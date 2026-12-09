import type { CheerioAPI } from 'cheerio';
import type { WayfairCountryCode, ProductDetailsRecord, Dimensions } from '../types.js';
import { getMarketplace, buildWayfairUrl } from '../config/countries.js';
import { isNotFound } from '../utils/html.js';
import {
  cleanText,
  isBadgeTitle,
  parseCountFromText,
  parsePrice,
  parseRating,
  parseDimensions,
  extractSpecifications,
  nowIso,
  tryExtractEmbeddedJson,
  titleFromPdpUrl,
} from '../utils/parsing.js';

function findProductInEmbedded(data: any): any | null {
  if (!data || typeof data !== 'object') return null;
  if (data.sku || data.displaySku || data.productName || data.name) return data;
  const candidates = [
    data.product,
    data.pdpData?.product,
    data.initialData?.product,
    data.pageProps?.product,
    data.props?.pageProps?.product,
  ];
  for (const c of candidates) {
    if (c && (c.sku || c.name || c.productName)) return c;
  }
  return null;
}

function brandFromSlug(url: string): string | null {
  const m = url.match(/\/pdp\/([a-z0-9-]+)-w\d{6,12}\.html/i);
  if (!m) return null;
  const parts = m[1].split('-');
  const brandParts: string[] = [];
  for (const part of parts) {
    if (/^(w\d+|sofa|chair|chaise|table|bed|rug|lamp|outdoor|indoor|with|and|the)$/i.test(part)) break;
    brandParts.push(part);
    if (brandParts.length >= 3) break;
  }
  if (!brandParts.length) return null;
  return brandParts.map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

function isJunkMaterial(value: string): boolean {
  return /^(fill:|frames-|none$|function|currentcolor)/i.test(value.trim())
    || value.length < 3
    || value.length > 80;
}

export function parseProductDetailsPage(
  html: string,
  $: CheerioAPI,
  sku: string,
  country: WayfairCountryCode,
  originalUrl?: string,
): ProductDetailsRecord {
  const marketplace = getMarketplace(country);
  const url = originalUrl || buildWayfairUrl(`/furniture/pdp/placeholder-${sku}.html`, country);
  const embeddedRoot = tryExtractEmbeddedJson(html);
  const embeddedProduct = findProductInEmbedded(embeddedRoot);

  const $main = $('#main, main, #bd, .product-detail-page, [data-test-id="product-detail"]').first();
  const mainHtml = $main.length ? ($main.html() || html) : html;
  const $scoped = $;
  const contentRoot = $main.length ? $main : $('body');

  let title = cleanText(
    $('h1').first().text() ||
    contentRoot.find('[data-test-id*="title"], [class*="product-title"], header h1').first().text(),
  );

  if (isBadgeTitle(title) || isNotFound(html)) {
    title = cleanText(embeddedProduct?.name || embeddedProduct?.productName) || titleFromPdpUrl(url) || title;
  }

  let brand = cleanText(
    contentRoot.find('a[href*="/brand/"]').first().text() ||
    contentRoot.find('[data-test-id*="brand"], .brand-name').first().text(),
  );

  if (!brand || brand.length < 2) {
    brand = cleanText(
      embeddedProduct?.manufacturer?.name ||
      embeddedProduct?.brand?.name ||
      embeddedProduct?.brand,
    );
  }

  if (!brand || brand.length < 2) {
    brand = brandFromSlug(url);
  }

  if (brand) brand = brand.replace(/\s*(®|™|view all|shop|collection).*$/i, '').trim();

  let price: number | null = parsePrice(String(embeddedProduct?.salePrice ?? embeddedProduct?.price ?? ''));
  let wasPrice: number | null = parsePrice(String(embeddedProduct?.listPrice ?? embeddedProduct?.wasPrice ?? ''));

  if (!price) {
    const priceCandidates = (mainHtml.match(/\$[\d,]+\.\d{2}/g) || []).map(p => parsePrice(p)).filter(Boolean) as number[];
    if (priceCandidates.length) {
      const sorted = [...new Set(priceCandidates)].sort((a, b) => a - b);
      price = sorted[0];
      wasPrice = sorted.length > 1 ? sorted[sorted.length - 1] : null;
    }
  }

  const discountText = mainHtml.match(/(\d+)%\s*Off/i);
  const discountPercent = discountText
    ? parseInt(discountText[1], 10)
    : (wasPrice && price ? Math.round(((wasPrice - price) / wasPrice) * 100) : null);

  const availText = contentRoot.find('[class*="availability"], [class*="ship"], [class*="delivery"]').first().text() || '';
  const availabilityText = cleanText(availText || 'See shipping options');
  const inStock = /in stock|available|ready to ship/i.test(availabilityText || '') && !/out of stock/i.test(availabilityText || '');
  const freeShipping = /free (shipping|delivery|fast delivery)/i.test(mainHtml + availabilityText);
  const shipsWithin = cleanText((mainHtml.match(/Get it .*?([A-Za-z]+,?\s*[A-Za-z]+\s*\d+[^<]{0,30})/i) || [])[1] || null);

  const ratingContainer = $('[class*="rating"], [class*="review"], [data-test-id*="rating"]').first().text()
    + ' ' + (mainHtml.match(/Rated\s+[\d.]+\s*out of 5 stars[^<]{0,80}/i)?.[0] || '');
  const rating = parseRating(String(embeddedProduct?.averageRating ?? embeddedProduct?.rating ?? ''))
    || parseRating(ratingContainer);
  const reviewCount = embeddedProduct?.reviewCount
    ?? embeddedProduct?.numReviews
    ?? parseCountFromText(ratingContainer.match(/(\d[\d,]*)\s*(?:reviews?|votes)/i)?.[1])
    ?? parseCountFromText(mainHtml.match(/(\d[\d,]*)\s*Reviews/i)?.[1]);

  const ratingBreakdown: Record<string, number> = {};
  const breakdownMatch = mainHtml.match(/(\d+)\s*%\s*(?:of reviewers|rated)\s*(\d)\s*star/i);
  if (breakdownMatch) {
    ratingBreakdown[breakdownMatch[2]] = parseInt(breakdownMatch[1], 10);
  }

  const isWayfairVerified = /Wayfair Verified/i.test(mainHtml)
    || contentRoot.find('img[alt*="Verified"], [class*="verified"]').length > 0;

  const description = cleanText(
    contentRoot.find('[class*="description"], #description, [class*="ProductOverview"]').first().text() ||
    embeddedProduct?.details?.description ||
    (mainHtml.match(/About This Product([\s\S]{80,700}?)(?:Features|Specifications|Details|Return)/i) || [])[1],
  );

  const highlights: string[] = [];
  contentRoot.find('[class*="feature"] li, [class*="highlight"] li').each((_, el) => {
    const t = cleanText($(el).text());
    if (t && t.length > 15 && t.length < 160 && !/wayfair|shop now|sale/i.test(t) && highlights.length < 6) {
      highlights.push(t);
    }
  });

  const specifications = extractSpecifications(mainHtml, $scoped);

  let dimensions: Dimensions | null = null;
  const dimMatch = mainHtml.match(/Overall Dimensions\s*([\d.'’\sXx×HWL]+)|(\d+(?:\.\d+)?)''\s*H?\s*[Xx×]\s*(\d+(?:\.\d+)?)''\s*W?\s*[Xx×]\s*(\d+(?:\.\d+)?)''/i);
  if (dimMatch) {
    dimensions = parseDimensions(dimMatch[0] || dimMatch[1]);
  } else {
    dimensions = parseDimensions(mainHtml);
  }
  if (!dimensions || !dimensions.width) {
    const specDim = specifications['Overall Dimensions'] || specifications['Product Dimensions'];
    if (specDim) dimensions = parseDimensions(String(specDim));
  }

  const materials: string[] = [];
  for (const key of ['Upholstery Material', 'Frame Material', 'Fill Material', 'Material']) {
    if (specifications[key]) materials.push(String(specifications[key]));
  }

  const assemblyRequired = /Assembly Required\s*Yes/i.test(mainHtml)
    || (specifications['Assembly Required'] === 'Yes');

  const variants: any[] = [];
  contentRoot.find('img[alt], [class*="swatch"], a[href*="piid"]').each((_, el) => {
    const alt = $(el).attr('alt') || '';
    const src = $(el).attr('src') || '';
    if (/Velvet|Color|Fabric/i.test(alt) && src) {
      const piid = (src.match(/(\d{8,12})/) || [])[1] || null;
      variants.push({ piid, color: cleanText(alt), image: src.startsWith('//') ? `https:${src}` : src });
    }
  });

  const imageUrls = new Set<string>();
  const imgSelector = contentRoot.find('img').length ? contentRoot.find('img') : $('img');
  imgSelector.each((_, el) => {
    let src = $(el).attr('src') || $(el).attr('data-src') || $(el).attr('data-lazy-src') || '';
    const alt = ($(el).attr('alt') || '').toLowerCase();
    if (!src || !src.includes('wfcdn.com/im/')) return;
    if (src.startsWith('//')) src = 'https:' + src;
    const clean = src.split(/[?#]/)[0];
    if (/resize-h(1[0-9]|[2-5][0-9])-w/i.test(clean) || /swatch|icon|thumb|badge|logo|arrow/i.test(alt + clean)) return;
    if (clean.length > 35) imageUrls.add(clean);
  });
  const og = mainHtml.match(/property="og:image"\s+content="([^"]+)"/i);
  if (og) imageUrls.add(og[1]);
  const imageArr = Array.from(imageUrls).slice(0, 25);

  const customerPhotoCount = parseCountFromText(mainHtml.match(/(\d+)\s*(customer photo|photo from customer)/i)?.[1]);
  const qAndACount = parseCountFromText(mainHtml.match(/(\d+)\s*(questions?|Q&A)/i)?.[1]);

  const breadcrumbs: string[] = [];
  contentRoot.find('a[href*="/cat/"], [class*="breadcrumb"] a, nav[aria-label*="breadcrumb"] a').each((_, el) => {
    const t = cleanText($(el).text());
    if (t && t.length > 2 && t.length < 40) breadcrumbs.push(t);
  });

  const fulfilledBy = /Wayfair|ships from/i.test(mainHtml) ? 'Wayfair' : null;

  return {
    featureType: 'product_details',
    country,
    scrapedAt: nowIso(),
    url,
    sku: sku.toLowerCase(),
    title: title || null,
    brand: brand || null,
    price,
    wasPrice: wasPrice && wasPrice > (price || 0) ? wasPrice : null,
    discountPercent,
    currency: marketplace.currency,
    inStock,
    availabilityText,
    freeShipping,
    shipsWithin,
    deliveryEstimate: null,
    rating,
    reviewCount: typeof reviewCount === 'number' ? reviewCount : null,
    ratingBreakdown: Object.keys(ratingBreakdown).length ? ratingBreakdown : null,
    isWayfairVerified,
    description,
    highlights,
    specifications,
    dimensions,
    materials: materials.filter(m => m && !isJunkMaterial(m)).slice(0, 6),
    assemblyRequired,
    variants: variants.slice(0, 12),
    imageUrls: imageArr,
    customerPhotoCount,
    qAndACount,
    breadcrumbs: breadcrumbs.slice(0, 6),
    categories: breadcrumbs,
    fulfilledBy,
  };
}
