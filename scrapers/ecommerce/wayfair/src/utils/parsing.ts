export function nowIso(): string {
  return new Date().toISOString();
}

export function parsePrice(text: string | null | undefined): number | null {
  if (!text) return null;
  const cleaned = text.replace(/[^\d.,]/g, '').replace(/,/g, '');
  const value = parseFloat(cleaned);
  if (!Number.isFinite(value) || value <= 0) return null;
  return value;
}

export function parseRating(text: string | null | undefined): number | null {
  if (!text) return null;
  const match = text.match(/([\d.]+)/);
  if (!match) return null;
  const v = parseFloat(match[1]);
  return (Number.isFinite(v) && v > 0 && v <= 5) ? Math.round(v * 100) / 100 : null;
}

export function parseReviewCount(text: string | null | undefined): number | null {
  if (!text) return null;
  const match = text.replace(/,/g, '').match(/(\d+)/);
  const v = match ? parseInt(match[1], 10) : null;
  return Number.isFinite(v) ? v : null;
}

export function calcDiscountPercent(current: number | null, original: number | null): number | null {
  if (!current || !original || original <= current) return null;
  return Math.round(((original - current) / original) * 100);
}

/** Parse strings like "48'' W x 32'' H x 22'' D" or "45 lbs" into structured dims */
export function parseDimensions(text: string | null | undefined): { width: number|null; height: number|null; depth: number|null; weight: number|null; unit: string|null } {
  if (!text) return { width: null, height: null, depth: null, weight: null, unit: null };
  const result: any = { width: null, height: null, depth: null, weight: null, unit: null };

  // Common patterns
  const dimMatch = text.match(/([\d.]+)\s*['′]?\s*[Ww]?\s*[xX×]\s*([\d.]+)\s*['′]?\s*[Hh]?\s*[xX×]\s*([\d.]+)\s*['′]?\s*[Dd]?/);
  if (dimMatch) {
    result.width = parseFloat(dimMatch[1]) || null;
    result.height = parseFloat(dimMatch[2]) || null;
    result.depth = parseFloat(dimMatch[3]) || null;
  }

  const weightMatch = text.match(/([\d.]+)\s*(lbs?|lb|kg|kilograms?)/i);
  if (weightMatch) {
    result.weight = parseFloat(weightMatch[1]) || null;
    result.unit = weightMatch[2].toLowerCase().includes('lb') ? 'lbs' : 'kg';
  }

  // Fallback unit detection
  if (!result.unit && /in|inch|"/i.test(text)) result.unit = 'in';

  return result;
}

/** Wayfair SKUs are always `w` + digits at the end of PDP slugs, e.g. `-w111295678.html` */
export const WAYFAIR_SKU_IN_URL = /-w(\d{6,12})\.html/i;
export const WAYFAIR_SKU_VALID = /^w\d{6,12}$/i;

export function extractSkuFromUrl(url: string): string | null {
  const m = url.match(WAYFAIR_SKU_IN_URL);
  return m ? `w${m[1]}`.toLowerCase() : null;
}

export function isValidWayfairSku(sku: string): boolean {
  return WAYFAIR_SKU_VALID.test(sku.trim().toLowerCase());
}

export function normalizeWayfairSku(raw: string): string | null {
  const cleaned = String(raw).trim().toLowerCase().replace(/^w?/, 'w');
  return isValidWayfairSku(cleaned) ? cleaned : null;
}

const BADGE_TITLE_PATTERN = /^(sale|bundle\s*&\s*save|wayfair verified|clearance|deal|july 4th deal|limited time|new|best seller|flash deal|open box)$/i;

export function isBadgeTitle(title: string | null | undefined): boolean {
  if (!title) return true;
  const t = title.trim();
  return t.length < 4 || BADGE_TITLE_PATTERN.test(t);
}

/** Derive a readable title from the PDP URL slug when card text is a promo badge */
export function titleFromPdpUrl(url: string): string | null {
  const m = url.match(/\/pdp\/(.+?)-w\d{6,12}\.html/i);
  if (!m) return null;
  const words = m[1].split('-').filter(Boolean);
  if (!words.length) return null;
  return words
    .map(w => (/^\d+$/.test(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractPdpPathFromHtml(html: string): string[] {
  const paths = new Set<string>();
  const re = /(\/[a-z0-9-]+\/pdp\/[a-z0-9-]+-w\d{6,12}\.html)/gi;
  for (const m of html.matchAll(re)) paths.add(m[1]);
  return [...paths];
}

export function parseDiscount(current: number | null, original: number | null): number | null {
  if (!current || !original || original <= current) return null;
  return Math.round(((original - current) / original) * 100);
}

export function parseCountFromText(text: string | null | undefined): number | null {
  if (!text) return null;
  const cleaned = text.replace(/,/g, '');
  const match = cleaned.match(/(\d+)/);
  if (!match) return null;
  const v = parseInt(match[1], 10);
  return Number.isFinite(v) ? v : null;
}

export function cleanText(text: string | null | undefined): string | null {
  if (!text) return null;
  return text.replace(/\s+/g, ' ').trim() || null;
}

/** Extract key-value specs from common Wayfair spec blocks - richer normalizer */
export function extractSpecifications(html: string, $: any): Record<string, string | number> {
  const specs: Record<string, string | number> = {};

  // dl/dt/dd, tables, or common spec label/value patterns
  $('dt, .spec-name, [class*="spec-label"], [class*="attribute-label"]').each((_: any, el: any) => {
    const key = cleanText($(el).text());
    const valEl = $(el).next('dd, .spec-value, [class*="spec-value"], [class*="attribute-value"]');
    let val = cleanText(valEl.text());
    if (key && val) {
      // Normalize common keys
      const normKey = key.replace(/[:\s]+$/,'').trim();
      specs[normKey] = val;
    }
  });

  // Table based specs
  $('table tr, .spec-row').each((_: any, row: any) => {
    const cells = $(row).find('td, th');
    if (cells.length >= 2) {
      const k = cleanText(cells.eq(0).text());
      const v = cleanText(cells.eq(1).text());
      if (k && v && !specs[k]) specs[k] = v;
    }
  });

  // Text based "Overall Dimensions 27.7'' H X ..."
  const dimText = html.match(/Overall Dimensions\s*([\d.'’\sXx×]+[A-Za-z]*)/i);
  if (dimText) specs['Overall Dimensions'] = dimText[1].trim();

  // From visible text blocks
  const otherDims = html.match(/(\d+(?:\.\d+)?)''\s*[HhWwDdLl]\s*[Xx×]\s*(\d+(?:\.\d+)?)''\s*[HhWwDdLl]\s*[Xx×]\s*(\d+(?:\.\d+)?)''\s*[HhWwDdLl]/i);
  if (otherDims) {
    specs['Parsed Dimensions'] = `${otherDims[1]} H x ${otherDims[2]} W x ${otherDims[3]} L`;
  }

  // Weight capacity
  const weightCap = html.match(/Weight Capacity\s*(\d+)\s*(lb|lbs)/i);
  if (weightCap) specs['Weight Capacity'] = `${weightCap[1]} lb`;

  // Assembly
  const assembly = /Assembly Required\s*(No|Yes)/i.exec(html);
  if (assembly) specs['Assembly Required'] = assembly[1];

  // Warranty / other common
  const warranty = html.match(/(\d+)\s*Year(?:s)?\s*(?:Limited\s*)?Warranty/i);
  if (warranty) specs['Warranty'] = `${warranty[1]} Year`;

  return specs;
}

/**
 * Optional GraphQL / embedded data discovery.
 * Wayfair sometimes embeds data in __NEXT_DATA__ or similar.
 * We treat it as a bonus source only — never the only source.
 */
export function tryExtractEmbeddedJson(html: string): any | null {
  try {
    // Next.js style - more flexible
    let nextDataMatch = html.match(/<script[^>]*id=["']__NEXT_DATA__["'][^>]*>([\s\S]+?)<\/script>/i);
    if (!nextDataMatch) nextDataMatch = html.match(/__NEXT_DATA__\s*=\s*({[\s\S]+?});/i);
    if (nextDataMatch) {
      const json = JSON.parse(nextDataMatch[1]);
      const pageProps = json.props?.pageProps || json;
      // Look for product data inside
      if (pageProps?.product || pageProps?.pdpData || pageProps?.initialData) {
        return pageProps;
      }
      return pageProps;
    }

    // Apollo / Relay / other
    const apollo = html.match(/window\.__APOLLO_STATE__\s*=\s*({[\s\S]+?});/i);
    if (apollo) return JSON.parse(apollo[1]);

    const relay = html.match(/__RELAY_STORE__\s*=\s*({[\s\S]+?});/i);
    if (relay) return JSON.parse(relay[1]);
  } catch {
    // ignore
  }
  return null;
}

