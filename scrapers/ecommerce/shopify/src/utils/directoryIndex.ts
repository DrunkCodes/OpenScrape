/**
 * Merchant store directory.
 *
 * Supplies store records grouped by niche and country. Each group carries the
 * store name, website, product tags, country and product count.
 *
 * Scale: 400+ niches are covered.
 */

import type { ShopifyClient } from './client.js';

export interface DirectoryStore {
  storeName: string;
  storeUrl: string;
  tags: string[];
  country: string;
  productCount: number;
  avgPrice: string;
}

/**
 * Map of common user-facing category keywords to index niche slugs.
 * Used when user searches by category (e.g., "clothing" → "clothing-stores").
 */
const CATEGORY_TO_NICHE: Record<string, string> = {
  // Fashion & Apparel
  clothing: 'clothing-stores',
  fashion: 'clothing-stores',
  streetwear: 'streetwear-stores',
  jewelry: 'jewelry-stores',
  watches: 'watches-stores',
  luxury: 'luxury-watches-stores',
  sneakers: 'sneakers-stores',
  shoes: 'shoes-stores',
  boots: 'boots-stores',
  handbags: 'handbags-stores',
  lingerie: 'lingerie-stores',
  swimwear: 'swimwear-stores',
  activewear: 'fitness-wear-stores',
  'gym clothes': 'gym-clothes-stores',
  sportswear: 'sportswear-stores',
  hats: 'hats-stores',
  socks: 'socks-stores',
  underwear: 'underwear-stores',
  dresses: 'dresses-stores',
  jeans: 'jeans-stores',
  sunglasses: 'sunglasses-stores',
  belts: 'belts-stores',
  scarves: 'scarves-stores',

  // Beauty & Personal Care
  skincare: 'skincare-stores',
  cosmetics: 'cosmetics-stores',
  makeup: 'makeup-stores',
  perfume: 'perfume-stores',
  fragrance: 'fragrance-stores',
  'hair extensions': 'hair-extensions-stores',
  'hair care': 'hair-care-stores',
  soap: 'soap-stores',
  'nail care': 'nail-care-stores',

  // Home & Garden
  furniture: 'furniture-stores',
  'home decor': 'home-decor-stores',
  'kitchen tools': 'kitchen-tools-stores',
  'candles': 'candles-stores',
  rugs: 'rugs-stores',
  lighting: 'lighting-stores',
  'bedding': 'bedding-stores',
  'pillows': 'pillows-stores',
  plants: 'plants-stores',
  gardening: 'gardening-tools-stores',

  // Food & Beverage
  coffee: 'coffee-stores',
  tea: 'tea-stores',
  snacks: 'snacks-stores',
  candy: 'candy-stores',
  chocolate: 'chocolate-stores',
  protein: 'protein-stores',
  supplements: 'vitamins-stores',
  wine: 'wine-stores',
  beer: 'beer-stores',
  spirits: 'spirits-stores',

  // Health & Wellness
  fitness: 'fitness-equipment-stores',
  'fitness equipment': 'fitness-equipment-stores',
  yoga: 'yoga-mats-stores',
  wellness: 'wellness-stores',
  vitamins: 'vitamins-stores',

  // Electronics & Tech
  gadget: 'gadget-stores',
  electronics: 'electronics-stores',
  headphones: 'headphones-stores',
  'smart home': 'smart-home-stores',

  // Pets
  pet: 'pet-stores',
  'pet food': 'pet-food-stores',
  'pet accessories': 'pet-accessories-stores',

  // Sports & Outdoors
  football: 'football-stores',
  soccer: 'soccer-stores',
  baseball: 'baseball-stores',
  tennis: 'tennis-stores',
  golf: 'golf-stores',
  hiking: 'hiking-boots-stores',
  camping: 'camping-stores',
  fishing: 'fishing-stores',
  cycling: 'cycling-stores',

  // Kids & Baby
  'baby clothes': 'baby-clothes-stores',
  'kids clothing': 'kids-clothing-stores',
  toys: 'educational-toys-stores',

  // Other
  stickers: 'stickers-stores',
  'trading cards': 'trading-cards-stores',
  'pokemon cards': 'pokemon-cards-stores',
  collectibles: 'collectibles-stores',
  vinyl: 'vinyl-stores',
  music: 'music-stores',
  gaming: 'gaming-stores',
  vape: 'vape-stores',
};

/**
 * Map country names to index country slugs.
 */
const COUNTRY_SLUGS: Record<string, string> = {
  us: 'united-states',
  usa: 'united-states',
  'united states': 'united-states',
  uk: 'united-kingdom',
  'united kingdom': 'united-kingdom',
  gb: 'united-kingdom',
  australia: 'australia',
  ca: 'canada',
  canada: 'canada',
  india: 'india',
  germany: 'germany',
  de: 'germany',
  france: 'france',
  japan: 'japan',
  'new zealand': 'new-zealand',
  nz: 'new-zealand',
  singapore: 'singapore',
  'south africa': 'south-africa',
  philippines: 'philippines',
  mexico: 'mexico',
  brazil: 'brazil',
  italy: 'italy',
  spain: 'spain',
  netherlands: 'netherlands',
  pakistan: 'pakistan',
  belgium: 'belgium',
  sweden: 'sweden',
};

const MODIFIER_WORDS = [
  'organic', 'natural', 'premium', 'luxury', 'handmade', 'vintage',
  'sustainable', 'eco-friendly', 'modern', 'classic', 'best', 'top',
  'new', 'hot', 'trending', 'custom', 'personalized', 'wholesale',
  'bulk', 'dropshipping', 'print-on-demand', 'pod', 'branded',
];

/**
 * Resolve a user-provided niche/category string to an index niche slug.
 * Returns the slug (e.g., "clothing-stores") or null if not found.
 *
 * Handles multi-word niches by trying:
 * 1. Direct match in CATEGORY_TO_NICHE
 * 2. Exact slug (e.g., "clothing-stores")
 * 3. Strip modifiers and retry (e.g., "organic skincare" → "skincare-stores")
 * 4. Fall back to base word (e.g., "organic skincare" → "skincare-stores")
 */
export function resolveNicheSlug(niche: string): string | null {
  const lower = niche.toLowerCase().trim();

  // Direct match
  if (CATEGORY_TO_NICHE[lower]) return CATEGORY_TO_NICHE[lower];

  // Check if it's already a slug (e.g., "clothing-stores")
  if (lower.endsWith('-stores')) return lower;

  // Try adding "-stores" suffix
  const withSuffix = lower.replace(/\s+/g, '-') + '-stores';
  if (CATEGORY_TO_NICHE[lower] || Object.values(CATEGORY_TO_NICHE).includes(withSuffix)) {
    return CATEGORY_TO_NICHE[lower] || withSuffix;
  }

  // Strip modifier words and retry
  const words = lower.split(/\s+/);
  const stripped = words.filter((w) => !MODIFIER_WORDS.includes(w));
  if (stripped.length > 0 && stripped.length < words.length) {
    const strippedSlug = stripped.join('-') + '-stores';
    if (Object.values(CATEGORY_TO_NICHE).includes(strippedSlug)) {
      return strippedSlug;
    }
    // Try direct match for stripped words
    const strippedKey = stripped.join(' ');
    if (CATEGORY_TO_NICHE[strippedKey]) {
      return CATEGORY_TO_NICHE[strippedKey];
    }
  }

  // Fall back to the full slug (even if it might not exist)
  return withSuffix;
}

/**
 * Resolve a user-provided country string to an index country slug.
 */
export function resolveCountrySlug(country: string): string | null {
  const lower = country.toLowerCase().trim();
  return COUNTRY_SLUGS[lower] || lower.replace(/\s+/g, '-');
}

/**
 * Fetch stores for a single niche.
 *
 * `exists` reports whether the niche had any results. `failed` reports that the
 * store records could not be reached at all — kept separate so a temporary
 * failure is never reported to the user as "no stores match this niche".
 */
export async function fetchNichePage(
  client: ShopifyClient,
  nicheSlug: string,
): Promise<{ stores: DirectoryStore[]; exists: boolean; failed: boolean }> {
  const url = `https://www.eachspy.com/shopify/${nicheSlug}/`;

  try {
    const html = await client.fetchText(url, {
      referer: 'https://www.eachspy.com/shopify/stores/',
      timeout: 15_000,
    });

    // An empty or removed niche is normal — the caller falls back gracefully.
    const isGone = html.includes('Gone | EACHSPY') || html.includes('<title>Gone') || html.length < 500;
    if (isGone) {
      return { stores: [], exists: false, failed: false };
    }

    return { stores: parseStoreTable(html), exists: true, failed: false };
  } catch {
    return { stores: [], exists: false, failed: true };
  }
}

/**
 * Find similar niches from our index that match a user's query.
 * Used to suggest alternatives when a niche doesn't exist.
 */
export function findSimilarNiches(query: string): string[] {
  const lower = query.toLowerCase().trim();
  const words = lower.split(/\s+/).filter((w) => w.length > 2 && !MODIFIER_WORDS.includes(w));

  if (words.length === 0) return [];

  // Score each niche by word overlap
  const scored: { niche: string; score: number }[] = [];
  for (const key of Object.keys(CATEGORY_TO_NICHE)) {
    const nicheWords = key.split(/\s+/);
    let score = 0;
    for (const w of words) {
      for (const nw of nicheWords) {
        if (nw === w || nw.includes(w) || w.includes(nw)) {
          score += 1;
        }
      }
    }
    if (score > 0) {
      scored.push({ niche: key, score });
    }
  }

  // Also check for substring matches in slug names
  for (const [key, slug] of Object.entries(CATEGORY_TO_NICHE)) {
    if (scored.some((s) => s.niche === key)) continue;
    for (const w of words) {
      if (slug.includes(w) || key.includes(w)) {
        scored.push({ niche: key, score: 0.5 });
        break;
      }
    }
  }

  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, 5)
    .map((s) => s.niche);
}

/**
 * Fetch stores from a country page.
 * Returns ~15 featured stores for that country.
 */
export async function fetchCountryPage(
  client: ShopifyClient,
  countrySlug: string,
): Promise<DirectoryStore[]> {
  const url = `https://www.eachspy.com/shopify/stores-in-${countrySlug}/`;

  try {
    const html = await client.fetchText(url, {
      referer: 'https://www.eachspy.com/shopify/stores/',
      timeout: 15_000,
    });

    return parseStoreTable(html);
  } catch {
    return [];
  }
}

/**
 * Fetch stores from the main "newly added" page.
 * Returns the latest ~12 stores.
 */
export async function fetchMainPage(
  client: ShopifyClient,
): Promise<DirectoryStore[]> {
  const url = 'https://www.eachspy.com/shopify/stores/';

  try {
    const html = await client.fetchText(url, {
      timeout: 15_000,
    });

    return parseStoreTable(html);
  } catch {
    return [];
  }
}

/**
 * Get all available niche slugs from the main page.
 * Returns ~400 niche slugs.
 */
export async function getAllNicheSlugs(
  client: ShopifyClient,
): Promise<string[]> {
  try {
    const html = await client.fetchText('https://www.eachspy.com/shopify/stores/', {
      timeout: 15_000,
    });

    const slugs = new Set<string>();
    const regex = /href="\/shopify\/([a-z0-9-]+-stores)\/"/g;
    let match;
    while ((match = regex.exec(html)) !== null) {
      const slug = match[1];
      // Exclude theme pages and country pages
      if (!slug.includes('-theme-') && !slug.includes('-stores-in-')) {
        slugs.add(slug);
      }
    }
    return [...slugs];
  } catch {
    return [];
  }
}

/**
 * Parse the HTML table from a directory page into store records.
 *
 * HTML structure per row:
 * <tr>
 *   <td><div><img ... domain="..."><span class="text-sm font-medium">domain.com</span></div></td>
 *   <td class="text-sm">Store Title</td>
 *   <td><div><span class="badge ...">tag1</span><span ...>tag2</span></div></td>
 *   <td class="text-center text-sm">US</td>
 *   <td class="text-center text-sm">146</td>
 *   <td class="text-center text-sm">77.33 USD</td>  ← optional
 * </tr>
 */
/** Titles that are really a promotion, not a brand name. */
const PROMOTIONAL_TITLE = /\b(giveaway|give away|coupon|discount|sale|off\b|black friday|cyber monday|deal of the day|free shipping|free gift|shop now|order now|official site|homepage)\b/i;

/** Prefer the index merchant name over the SEO page title. */
function pickStoreName(name: string, title: string, domain: string): string {
  const n = name.replace(/\s+/g, ' ').trim();
  const t = title.replace(/\s+/g, ' ').trim();
  const fromDomain = domain.replace(/^www\./, '').split('.')[0] || domain;
  const short = (s: string) => {
    const part = s.split(/\s*[|–—]\s*|\s+-\s+/)[0]?.trim() || s;
    return part.length >= 2 && part.length <= 60 ? part : s;
  };
  // The directory often lists the bare domain where the brand name belongs, so
  // a readable title is preferred — unless the title is just a promotion.
  const looksLikeDomain = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(n);
  if (!looksLikeDomain && n && n.length <= 60 && !/[|]/.test(n) && !/^explore |^offizieller |^official /i.test(n)) {
    return n;
  }
  const fromTitle = t && !PROMOTIONAL_TITLE.test(t) ? short(t) : '';
  if (fromTitle && fromTitle.length <= 60 && !PROMOTIONAL_TITLE.test(fromTitle)) return fromTitle;
  // A clean domain label beats a promotional title, e.g. "rickyandthebossman".
  const fromDomainLabel = fromDomain.replace(/[-_]+/g, ' ').trim();
  if (fromDomainLabel && fromDomainLabel.length <= 60 && !/^(www|shop|store|shopify)$/i.test(fromDomainLabel)) {
    return fromDomainLabel;
  }
  if (n) return short(n);
  return fromDomain;
}

function parseStoreTable(html: string): DirectoryStore[] {
  const stores: DirectoryStore[] = [];

  // Split into rows — find all <tr> blocks
  const rowRegex = /<tr>([\s\S]*?)<\/tr>/g;
  let rowMatch;

  while ((rowMatch = rowRegex.exec(html)) !== null) {
    const row = rowMatch[1];

    // Skip header rows
    if (row.includes('<th')) continue;

    // Extract domain from favicon img src: domain="c2.clothing" or domain="saya.pk"
    const domainMatch = row.match(/domain=([a-z0-9.-]+)/i);
    if (!domainMatch) continue;
    const domain = domainMatch[1];

    // Extract store name: modern EachSpy uses font-medium text-base-content, legacy uses text-sm font-medium
    const nameMatch = row.match(/class="[^"]*font-medium[^"]*">([^<]+)<\/span>/i) ||
                      row.match(/class="text-sm font-medium">(.*?)<\/span>/i);
    const storeName = nameMatch ? decodeHtmlEntities(nameMatch[1].trim()) : domain;

    // Extract title
    const titleMatch = row.match(/<td class="[^"]*text-base-content\/70[^"]*">([\s\S]*?)<\/td>/i) ||
                       row.match(/<td class="text-sm">(.*?)<\/td>/i);
    const title = titleMatch ? decodeHtmlEntities(titleMatch[1].replace(/<[^>]+>/g, '').trim()) : storeName;

    // Extract tags
    const tags: string[] = [];
    const tagRegex = /class="(?:dd-badge|badge)[^"]*">([^<]+)<\/span>/g;
    let tagMatch;
    while ((tagMatch = tagRegex.exec(row)) !== null) {
      const tag = decodeHtmlEntities(tagMatch[1].trim());
      if (tag && !tags.includes(tag)) tags.push(tag);
    }

    // Extract country
    let country = '';
    const countryMatch = row.match(/class="[^"]*whitespace-nowrap[^"]*text-base-content\/70[^"]*">([A-Z-]+)<\/td>/i) ||
                         row.match(/class="text-center text-sm">(?:.*?>)?([A-Z-]+)<\/td>/i);
    if (countryMatch) {
      country = countryMatch[1].trim();
    }

    // Extract product count
    let productCount = 0;
    const nums = [...row.matchAll(/<td[^>]*class="[^"]*tabular-nums[^"]*"[^>]*>([0-9,]+)<\/td>/g)].map((m) => m[1]);
    if (nums.length > 0) {
      productCount = parseInt(nums[nums.length - 1].replace(/,/g, ''), 10) || 0;
    } else {
      const legacyCount = row.match(/class="text-center text-sm">(?:.*?>)?([0-9]+)<\/td>/i);
      if (legacyCount) productCount = parseInt(legacyCount[1], 10) || 0;
    }

    // Build store URL
    const storeUrl = `https://${domain}`;

    stores.push({
      storeName: pickStoreName(storeName, title, domain),
      storeUrl,
      tags,
      country,
      productCount,
      avgPrice: '',
    });
  }

  return stores;
}

/**
 * Decode common HTML entities.
 */
function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&#x27;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#x2F;/g, '/')
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(parseInt(code, 10)));
}
