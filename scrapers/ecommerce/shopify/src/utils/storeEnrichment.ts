/**
 * Store lead details.
 *
 * Adds public business contact details, social profiles and a short description
 * to a store. Lookups are bounded and parallelised so large collections stay
 * fast without exhausting memory.
 */

import type { ShopifyClient } from './client.js';
import {
  extractContactsFromHtml,
  extractCandidateUrls,
  extractDescriptionFromHtml,
  mapWithConcurrencyHunt,
  flattenSocials,
} from './emailHunt.js';
import type { ShopifyStore, EnrichedShopifyStore, RunContext, DatasetRecord } from '../types.js';

export interface EnrichmentConfig {
  enrichSocials?: boolean;
  enrichContact?: boolean;
  enrichThemeApps?: boolean;
  enrichCatalogIntel?: boolean;
}

/**
 * Add lead details to a single store.
 * Optionally add the active theme and installed apps.
 */
export async function enrichStore(
  store: ShopifyStore,
  client: ShopifyClient,
  config: EnrichmentConfig,
): Promise<EnrichedShopifyStore> {
  const enriched: EnrichedShopifyStore = {
    ...store,
    socials: undefined,
    contact: undefined,
  };

  // The store's own homepage carries most contact details.
  let homeHtml: string | null = null;
  try {
    const result = await client.smartFetch(store.storeUrl, {
      timeout: 12_000,
      minBodyLength: 200,
    });
    homeHtml = result.content;
  } catch {
    // Can't fetch store website — still try optional enrichments
    if (config.enrichThemeApps) {
      await enrichThemeApps(enriched, client);
    }
    if (config.enrichCatalogIntel) {
      try {
        const { fetchCatalogIntel } = await import('./catalogIntel.js');
        const intel = await fetchCatalogIntel(store.storeUrl, client, { maxPages: 1, lineupSize: 10 });
        const target = enriched as unknown as Record<string, unknown>;
        target.isShopify = intel.isShopify;
        target.currency = intel.currency;
        target.trueProductsCount = intel.trueProductsCount;
        target.trueCollectionsCount = intel.trueCollectionsCount;
        target.priceMin = intel.priceMin;
        target.priceMax = intel.priceMax;
        target.priceAvg = intel.priceAvg;
        target.compareAtRate = intel.compareAtRate;
        target.avgDiscountPct = intel.avgDiscountPct;
        target.outOfStockRate = intel.outOfStockRate;
        target.newArrivals30d = intel.newArrivals30d;
        target.catalogComplete = intel.catalogComplete;
        target.bestSellers = intel.bestSellers;
        target.newArrivals = intel.newArrivals;
        target.topDiscounts = intel.topDiscounts;
        target.catalogIntelComplete = true;
        if (intel.trueProductsCount !== null && enriched.productsCount == null) {
          target.productsCount = intel.trueProductsCount;
        }
      } catch {
        (enriched as unknown as Record<string, unknown>).catalogIntelComplete = false;
      }
    }
    return enriched;
  }

  // Extract from homepage
  const homeContacts = extractContactsFromHtml(homeHtml);
  let emails = homeContacts.emails;
  let socials = homeContacts.socials;
  let phones = homeContacts.phones;
  let description = extractDescriptionFromHtml(homeHtml);

  // Check if we have everything — fast path
  const hasAllData =
    (emails.length > 0 || !config.enrichContact) &&
    (socials.length > 0 || !config.enrichSocials) &&
    description;

  if (!hasAllData) {
    // Deep crawl: discover and fetch contact/about/FAQ/policy pages
    const candidateUrls = extractCandidateUrls(homeHtml, store.storeUrl);
    const maxCrawl = 8;

    const pages = await mapWithConcurrencyHunt(
      candidateUrls.slice(0, maxCrawl),
      4,
      async (url) => {
        try {
          const { content } = await client.smartFetch(url, {
            timeout: 10_000,
            minBodyLength: 100,
          });
          return content;
        } catch {
          return null;
        }
      },
    );

    // Merge all contacts from all crawled pages
    const allEmails = new Set(emails);
    const allSocials = new Set(socials);
    const allPhones = new Set(phones);

    for (const pageHtml of pages) {
      if (!pageHtml) continue;
      const contacts = extractContactsFromHtml(pageHtml);
      for (const e of contacts.emails) allEmails.add(e);
      for (const s of contacts.socials) allSocials.add(s);
      for (const p of contacts.phones) allPhones.add(p);

      // Fill in description from sub-pages
      if (!description) description = extractDescriptionFromHtml(pageHtml);
    }

    emails = [...allEmails];
    socials = [...allSocials];
    phones = [...allPhones];
  }

  // Apply results — emit FLAT fields so the DataTable picks them up.
  // storeUrl is identity: never rewritten. Phones stay capped and formatted.
  const enrichedAny = enriched as unknown as Record<string, unknown>;

  if (config.enrichContact) {
    const storeEmails = preferStoreEmails(emails, store.storeUrl);
    enrichedAny.email = storeEmails[0] || undefined;
    enrichedAny.emails = storeEmails.length > 0 ? storeEmails : undefined;
    const cappedPhones = phones.slice(0, 2);
    enrichedAny.phone = cappedPhones[0] || undefined;
    enrichedAny.phones = cappedPhones.length > 0 ? cappedPhones : undefined;
  }

  if (config.enrichSocials) {
    const socialsMap = flattenSocials(socials);
    const keys = Object.keys(socialsMap);
    enrichedAny.socials = keys.length ? socialsMap : undefined;
    if (keys.length) {
      enrichedAny.instagram = socialsMap.instagram || undefined;
      enrichedAny.facebook = socialsMap.facebook || undefined;
      enrichedAny.tiktok = socialsMap.tiktok || undefined;
      enrichedAny.twitter = socialsMap.twitter || undefined;
      enrichedAny.youtube = socialsMap.youtube || undefined;
      enrichedAny.linkedin = socialsMap.linkedin || undefined;
      enrichedAny.pinterest = socialsMap.pinterest || undefined;
    }
  }

  enrichedAny.description = description || enriched.description;

  // Theme & apps enrichment from secondary index
  if (config.enrichThemeApps) {
    await enrichThemeApps(enriched, client);
  }

  // Structured catalog intelligence (bounded storefront merchandising signals).
  // Failures leave catalog fields empty; the store row is still exported.
  if (config.enrichCatalogIntel) {
    try {
      const { fetchCatalogIntel } = await import('./catalogIntel.js');
      const intel = await fetchCatalogIntel(store.storeUrl, client, { maxPages: 1, lineupSize: 10 });
      const target = enriched as unknown as Record<string, unknown>;
      target.isShopify = intel.isShopify;
      target.currency = intel.currency;
      target.trueProductsCount = intel.trueProductsCount;
      target.trueCollectionsCount = intel.trueCollectionsCount;
      target.priceMin = intel.priceMin;
      target.priceMax = intel.priceMax;
      target.priceAvg = intel.priceAvg;
      target.compareAtRate = intel.compareAtRate;
      target.avgDiscountPct = intel.avgDiscountPct;
      target.outOfStockRate = intel.outOfStockRate;
      target.newArrivals30d = intel.newArrivals30d;
      target.catalogComplete = intel.catalogComplete;
      target.bestSellers = intel.bestSellers;
      target.newArrivals = intel.newArrivals;
      target.topDiscounts = intel.topDiscounts;
      target.catalogIntelComplete = true;
      // Prefer the verified catalog size when the directory estimate is missing.
      if (intel.trueProductsCount !== null && enriched.productsCount == null) {
        target.productsCount = intel.trueProductsCount;
      }
    } catch {
      (enriched as unknown as Record<string, unknown>).catalogIntelComplete = false;
    }
  }

  return enriched;
}

/**
 * Enrich store with theme and installed apps from the secondary index.
 * Fetches the store's page on our secondary data source and extracts
 * theme name + installed app names.
 */
async function enrichThemeApps(
  store: EnrichedShopifyStore,
  client: ShopifyClient,
): Promise<void> {
  const enrichedAny = store as unknown as Record<string, unknown>;

  // Extract domain from store URL
  let domain: string;
  try {
    domain = new URL(store.storeUrl).hostname;
  } catch {
    return;
  }

  // Fetch store page from secondary index
  const indexUrl = `https://www.storecensus.com/stores/${domain}`;

  try {
    const html = await client.fetchText(indexUrl, {
      referer: 'https://www.storecensus.com/stores',
      timeout: 15_000,
    });

    if (!html || html.length < 500) return;

    // Extract theme from "Shopify Theme" section
    const themeMatch = html.match(
      /Shopify Theme<\/p>\s*<p[^>]*class="[^"]*font-semibold[^"]*"[^>]*>([^<]+)<\/p>/,
    );
    if (themeMatch) {
      const theme = themeMatch[1].trim();
      if (theme && theme !== 'Unknown') {
        enrichedAny.theme = theme;
      }
    }

    // Extract installed apps from app links
    const apps: string[] = [];
    const appRegex = /class="[^"]*font-medium[^"]*gray-700[^"]*"[^>]*>([^<]+)<\/span>/g;
    let appMatch;
    while ((appMatch = appRegex.exec(html)) !== null) {
      const appName = appMatch[1].trim();
      if (appName && !apps.includes(appName)) {
        apps.push(appName);
      }
    }

    if (apps.length > 0) {
      enrichedAny.apps = apps;
    }
  } catch {
    // Secondary index fetch failed — not critical
  }
}

/** Mailboxes that exist for compliance rather than for sales conversations. */
const NON_SALES_MAILBOX = /^(privacy|legal|abuse|dpo|gdpr|compliance|security|dmca|spam|hostmaster|webmaster|postmaster|administrator|admin|jobs|careers|unsubscribe|no-?reply|noreply)/i;

/** Sales-facing mailboxes worth putting first. */
const SALES_MAILBOX = /^(hello|hi|contact|info|sales|support|customerservice|help|team|wholesale|orders|order|bookings|press|marketing|store|shop|buy|enquiries|enquiry|inquiries)/i;

/** Prefer emails on the store's own domain; drop other-merchant leftovers. */
function preferStoreEmails(emails: string[], storeUrl: string): string[] {
  let host = '';
  try {
    host = new URL(storeUrl).hostname.replace(/^www\./, '').toLowerCase();
  } catch {
    return rankEmails(emails).slice(0, 3);
  }
  const registrable = host.split('.').slice(-2).join('.');
  const matching = emails.filter((e) => {
    const eh = (e.split('@')[1] || '').replace(/^www\./, '').toLowerCase();
    return eh === host || eh === registrable || eh.endsWith(`.${host}`) || host.endsWith(`.${eh}`);
  });
  if (matching.length) return rankEmails(matching).slice(0, 3);
  // Personal inboxes are ok when the store has no domain mailbox; other brands are not.
  const personal = emails.filter((e) => /@(gmail|googlemail|outlook|hotmail|yahoo|icloud|proton)\./i.test(e));
  return rankEmails(personal).slice(0, 3);
}

/**
 * Order addresses so the most useful one is first. A store's `hello@` is far more
 * valuable than its `privacy@`, but compliance mailboxes are still kept (just
 * last) so nothing is silently dropped.
 */
function rankEmails(emails: string[]): string[] {
  return [...emails]
    .map((email, index) => {
      const local = (email.split('@')[0] || '').toLowerCase();
      let score = index; // preserve the original order as a tie-breaker
      if (SALES_MAILBOX.test(local)) score -= 100;
      else if (NON_SALES_MAILBOX.test(local)) score += 100;
      return { email, score };
    })
    .sort((a, b) => a.score - b.score)
    .map((entry) => entry.email);
}

/**
 * Enrich stores at bounded concurrency and push each row as soon as it is
 * ready — same live-list pattern as Google Maps PLACE_ENRICH_CONCURRENCY.
 */
export async function enrichAndPushStores(
  stores: ShopifyStore[],
  client: ShopifyClient,
  ctx: RunContext,
  config: EnrichmentConfig,
  maxResults: number,
): Promise<EnrichedShopifyStore[]> {
  const results: EnrichedShopifyStore[] = [];
  await mapWithConcurrencyHunt(stores, 5, async (store) => {
    if (results.length >= maxResults) return;
    try {
      const enriched = await enrichStore(store, client, config);
      if (results.length >= maxResults) return;
      results.push(enriched);
      await ctx.pushData(enriched as unknown as DatasetRecord);
    } catch {
      /* skip failed store */
    }
  });
  ctx.log.info(`Enriched ${results.length} stores`);
  return results;
}
