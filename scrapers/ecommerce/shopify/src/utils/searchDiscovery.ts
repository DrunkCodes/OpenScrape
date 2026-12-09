/**
 * Store Discovery — Find Shopify stores from the proprietary e-commerce index.
 *
 * Discovery strategies (in order):
 * 1. Niche pages — fetch stores by niche/category slug
 * 2. Country pages — fetch stores filtered by country
 * 3. Related niches — similar niches from our index
 * 4. Main page — fetch newly added stores
 *
 * When a niche doesn't exist in our index, we log a warning with
 * suggested alternatives and fall back gracefully.
 */

import type { ShopifyClient } from './client.js';
import type { ShopifyStore } from '../types.js';
import { SourceUnavailableError } from './errorHygiene.js';
import {
  fetchNichePage,
  fetchCountryPage,
  fetchMainPage,
  resolveNicheSlug,
  resolveCountrySlug,
  findSimilarNiches,
  type DirectoryStore,
} from './directoryIndex.js';

export interface DiscoveryOptions {
  maxResults?: number;
  country?: string;
  log?: (message: string) => void;
}

/**
 * Discover Shopify stores by niche, country, or keyword.
 */
export async function discoverStores(
  query: string,
  client: ShopifyClient,
  options: DiscoveryOptions = {},
): Promise<ShopifyStore[]> {
  const { maxResults = 25, country, log } = options;
  const allStores = new Map<string, DirectoryStore>();

  const countryCode = country ? countryCodeFor(country) : null;
  let anyFetchFailed = false;

  // Strategy 1: Try niche page for the query
  const nicheSlug = resolveNicheSlug(query);
  if (nicheSlug) {
    const { stores, exists, failed } = await fetchNichePage(client, nicheSlug);
    if (failed) anyFetchFailed = true;
    for (const store of stores) {
      allStores.set(store.storeUrl, store);
    }

    // If niche doesn't exist, suggest related niches instead
    if (!exists && stores.length === 0 && !failed) {
      const similar = findSimilarNiches(query).filter((n) => n.toLowerCase() !== query.toLowerCase());
      if (similar.length > 0) {
        log?.(`No stores matched "${query}". Related niches that do have results: ${similar.join(', ')}.`);
      } else {
        log?.(`No stores matched "${query}". Showing popular stores instead.`);
      }
    }
  }

  // Strategy 2: Try country page when a country was requested
  if (countryCode && matchedCount(allStores, countryCode) < maxResults) {
    const countrySlug = resolveCountrySlug(country as string);
    if (countrySlug) {
      const stores = await fetchCountryPage(client, countrySlug);
      for (const store of stores) {
        allStores.set(store.storeUrl, store);
      }
    }
  }

  // Strategy 3: If we need more stores, fetch related niches in parallel
  if (matchedCount(allStores, countryCode) < maxResults && nicheSlug) {
    const relatedNiches = getRelatedNiches(nicheSlug);
    const needed = maxResults - matchedCount(allStores, countryCode);
    const fetchCount = Math.min(relatedNiches.length, Math.max(1, Math.ceil(needed / 15)));

    const results = await Promise.all(
      relatedNiches.slice(0, fetchCount).map((slug) =>
        fetchNichePage(client, slug).then((r) => r.stores),
      ),
    );

    for (const stores of results) {
      for (const store of stores) {
        allStores.set(store.storeUrl, store);
      }
    }
  }

  // Strategy 4: Main page as last resort
  if (matchedCount(allStores, countryCode) < maxResults) {
    const stores = await fetchMainPage(client);
    for (const store of stores) {
      allStores.set(store.storeUrl, store);
    }
  }

  // Country filter is applied here so the caller's request is honoured even
  // when the directory pages return a worldwide mix.
  let pool = [...allStores.values()];
  if (countryCode) {
    const inCountry = pool.filter((s) => countryMatches(s.country, countryCode));
    // Never return an empty run just because the filter was strict — fall back
    // to the unfiltered pool only when the filter found nothing at all.
    if (inCountry.length > 0) pool = inCountry;
  }

  const results = dirStoresToShopify(pool, maxResults);

  // An empty run caused by a failed lookup must not be reported as "nothing
  // matched" — that sends users off to change a perfectly good search term.
  if (results.length === 0 && anyFetchFailed) {
    throw new SourceUnavailableError();
  }

  return results;
}

/** Count how many collected stores already match the requested country. */
function matchedCount(stores: Map<string, DirectoryStore>, countryCode: string | null): number {
  if (!countryCode) return stores.size;
  let count = 0;
  for (const store of stores.values()) {
    if (countryMatches(store.country, countryCode)) count += 1;
  }
  return count;
}


/**
 * Discover stores across multiple niches in parallel.
 */
export async function discoverByNiches(
  nicheSlugs: string[],
  client: ShopifyClient,
  options: DiscoveryOptions = {},
): Promise<ShopifyStore[]> {
  const { maxResults = 25, country, log } = options;
  const allStores = new Map<string, DirectoryStore>();

  const results = await Promise.all(
    nicheSlugs.map((slug) =>
      fetchNichePage(client, slug).then((r) => ({ slug, ...r })),
    ),
  );

  for (const { slug, stores, exists } of results) {
    if (!exists && stores.length === 0) {
      const similar = findSimilarNiches(slug.replace('-stores', ''));
      if (similar.length > 0) {
        log?.(`No stores matched "${slug}". Related niches that do have results: ${similar.join(', ')}.`);
      }
    }
    for (const store of stores) {
      allStores.set(store.storeUrl, store);
    }
  }

  // Filter by country if specified
  let filtered = [...allStores.values()];
  const code = country ? countryCodeFor(country) : null;
  if (code) {
    const inCountry = filtered.filter((s) => countryMatches(s.country, code));
    if (inCountry.length > 0) filtered = inCountry;
  }

  return dirStoresToShopify(filtered, maxResults);
}

/**
 * Discover stores by keyword search — try multiple related niches.
 */
export async function discoverByKeyword(
  keywords: string[],
  client: ShopifyClient,
  options: DiscoveryOptions = {},
): Promise<ShopifyStore[]> {
  const { maxResults = 25, country, log } = options;
  const allStores = new Map<string, DirectoryStore>();

  // Resolve each keyword to a niche slug and fetch
  const slugs = keywords
    .map((kw) => resolveNicheSlug(kw))
    .filter((s): s is string => s !== null);

  // Fetch all niche pages in parallel
  const results = await Promise.all(
    slugs.map((slug) =>
      fetchNichePage(client, slug).then((r) => ({ slug, ...r })),
    ),
  );

  const validNiches: string[] = [];
  const missingNiches: string[] = [];

  for (const { slug, stores, exists } of results) {
    if (exists && stores.length > 0) {
      validNiches.push(slug);
    } else {
      missingNiches.push(slug);
    }
    for (const store of stores) {
      allStores.set(store.storeUrl, store);
    }
  }

  // Log warnings for missing niches
  for (const slug of missingNiches) {
    const nicheName = slug.replace('-stores', '');
    const similar = findSimilarNiches(nicheName).filter((n) => n.toLowerCase() !== nicheName.toLowerCase());
    if (similar.length > 0) {
      log?.(`No stores matched "${nicheName}". Related niches that do have results: ${similar.join(', ')}.`);
    } else {
      log?.(`No stores matched "${nicheName}". Showing popular stores instead.`);
    }
  }

  // If no stores found from keywords, try related niches
  if (allStores.size === 0) {
    const relatedSlugs = slugs.flatMap((slug) => getRelatedNiches(slug));
    if (relatedSlugs.length > 0) {
      const relatedResults = await Promise.all(
        relatedSlugs.slice(0, 5).map((slug) =>
          fetchNichePage(client, slug).then((r) => r.stores),
        ),
      );
      for (const stores of relatedResults) {
        for (const store of stores) {
          allStores.set(store.storeUrl, store);
        }
      }
    }

    // Final fallback: main page
    if (allStores.size === 0) {
      const stores = await fetchMainPage(client);
      for (const store of stores) {
        allStores.set(store.storeUrl, store);
      }
    }
  }

  // Filter by country if specified
  let filtered = [...allStores.values()];
  const code = country ? countryCodeFor(country) : null;
  if (code) {
    const inCountry = filtered.filter((s) => countryMatches(s.country, code));
    if (inCountry.length > 0) filtered = inCountry;
  }

  return dirStoresToShopify(filtered, maxResults);
}

/**
 * Convert a list of directory stores to ShopifyStore records.
 */
function dirStoresToShopify(
  stores: Iterable<DirectoryStore>,
  maxResults: number,
): ShopifyStore[] {
  const results: ShopifyStore[] = [];
  for (const dirStore of stores) {
    if (results.length >= maxResults) break;
    results.push({
      storeName: dirStore.storeName,
      storeUrl: dirStore.storeUrl,
      tags: dirStore.tags,
      country: dirStore.country,
      productsCount: dirStore.productCount,
      avgPrice: dirStore.avgPrice,
      scrapedAt: new Date().toISOString(),
    });
  }
  return results;
}

/** Common country names → the 2-letter code the directory publishes. */
const COUNTRY_NAMES: Record<string, string> = {
  'united states': 'US',
  usa: 'US',
  america: 'US',
  'united kingdom': 'GB',
  uk: 'GB',
  'great britain': 'GB',
  england: 'GB',
  canada: 'CA',
  australia: 'AU',
  germany: 'DE',
  france: 'FR',
  italy: 'IT',
  spain: 'ES',
  netherlands: 'NL',
  belgium: 'BE',
  sweden: 'SE',
  india: 'IN',
  japan: 'JP',
  singapore: 'SG',
  'new zealand': 'NZ',
  mexico: 'MX',
  brazil: 'BR',
  philippines: 'PH',
  pakistan: 'PK',
  poland: 'PL',
  portugal: 'PT',
  ireland: 'IE',
  denmark: 'DK',
  norway: 'NO',
  switzerland: 'CH',
  austria: 'AT',
  turkey: 'TR',
  'south africa': 'ZA',
  'united arab emirates': 'AE',
  uae: 'AE',
  nigeria: 'NG',
  kenya: 'KE',
  indonesia: 'ID',
  malaysia: 'MY',
  thailand: 'TH',
  vietnam: 'VN',
  'hong kong': 'HK',
  israel: 'IL',
  greece: 'GR',
  finland: 'FI',
  'czech republic': 'CZ',
  czechia: 'CZ',
  romania: 'RO',
  hungary: 'HU',
  argentina: 'AR',
  chile: 'CL',
  colombia: 'CO',
  peru: 'PE',
  'saudi arabia': 'SA',
  egypt: 'EG',
  morocco: 'MA',
  ukraine: 'UA',
  russia: 'RU',
  china: 'CN',
  'south korea': 'KR',
  korea: 'KR',
  taiwan: 'TW',
  bangladesh: 'BD',
  'sri lanka': 'LK',
  nepal: 'NP',
  bulgaria: 'BG',
  croatia: 'HR',
  slovakia: 'SK',
  slovenia: 'SI',
  lithuania: 'LT',
  latvia: 'LV',
  estonia: 'EE',
  serbia: 'RS',
  iceland: 'IS',
  luxembourg: 'LU',
};

/** Resolve any user-provided country string to a 2-letter code (or null). */
export function countryCodeFor(country: string): string | null {
  const lower = country.trim().toLowerCase();
  if (!lower) return null;
  if (COUNTRY_NAMES[lower]) return COUNTRY_NAMES[lower];
  if (/^[a-z]{2}$/i.test(lower)) return lower.toUpperCase();
  return null;
}

/** True when a directory country value satisfies the requested country code. */
export function countryMatches(storeCountry: string, countryCode: string): boolean {
  const value = (storeCountry || '').trim().toUpperCase();
  if (!value) return false;
  return value === countryCode;
}


/**
 * Get related niche slugs for a given niche.
 */
function getRelatedNiches(nicheSlug: string): string[] {
  const nicheGroups: Record<string, string[]> = {
    'clothing-stores': [
      'streetwear-stores', 'fashion-accessories-stores', 'womens-clothing-stores',
      'mens-clothing-stores', 'activewear-stores', 'gym-clothes-stores',
      'vintage-clothing-stores', 'luxury-fashion-stores',
    ],
    'streetwear-stores': [
      'clothing-stores', 'sneakers-stores', 'graphic-tees-stores',
      'hoodies-stores', 'caps-stores',
    ],
    'jewelry-stores': [
      'watches-stores', 'luxury-watches-stores', 'rings-stores',
      'bracelets-stores', 'earrings-stores', 'necklaces-stores',
    ],
    'skincare-stores': [
      'cosmetics-stores', 'makeup-stores', 'hair-care-stores',
      'beauty-products-stores', 'serum-stores', 'soap-stores',
      'face-cream-stores', 'moisturizer-stores',
    ],
    'organic-skincare-stores': [
      'skincare-stores', 'cosmetics-stores', 'beauty-products-stores',
    ],
    'pet-stores': [
      'pet-food-stores', 'pet-accessories-stores', 'dog-products-stores',
      'cat-products-stores', 'pet-toys-stores',
    ],
    'coffee-stores': [
      'tea-stores', 'espresso-stores', 'kitchen-tools-stores',
      'specialty-coffee-stores',
    ],
    'home-decor-stores': [
      'furniture-stores', 'candles-stores', 'lighting-stores',
      'rugs-stores', 'wall-art-stores',
    ],
    'fitness-equipment-stores': [
      'yoga-mats-stores', 'gym-clothes-stores', 'resistance-bands-stores',
      'dumbbells-stores', 'treadmills-stores',
    ],
    'sneakers-stores': [
      'shoes-stores', 'athletic-shoes-stores', 'boots-stores',
      'streetwear-stores',
    ],
    'handbags-stores': [
      'shoulder-bags-stores', 'tote-bags-stores', 'wallets-stores',
      'designer-bags-stores',
    ],
    'soap-stores': [
      'skincare-stores', 'bath-products-stores', 'beauty-products-stores',
    ],
  };

  return nicheGroups[nicheSlug] || [];
}
