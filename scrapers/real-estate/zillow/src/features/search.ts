/**
 * Property search feature for Zillow scraper.
 * Searches for properties by location, status, type, and other criteria.
 */

import * as cheerio from 'cheerio';
import type { ActorInput, PropertyListing, RunContext } from '../types.js';
import { emptyPropertyListing } from '../types.js';
import type { RunState } from '../utils/runState.js';
import type { ZillowClient } from '../utils/zillowClient.js';
import { extractZpid, parsePrice, parseNumber, cleanText } from '../utils/parse.js';
import { mapWithConcurrency, DETAIL_CONCURRENCY } from '../utils/concurrency.js';
import { enrichAgentContact } from '../utils/leadEnrichment.js';
import { safeErrorMessage } from '../utils/safeLog.js';
import { SpendingLimitReachedError } from '../utils/spendingLimit.js';
import { emptyAgentContact } from '../types.js';
import { fetchPropertyDetails } from './propertyDetails.js';

/** Enrich missing agent contacts (email-first) when an agent or brokerage name is present. */
async function maybeEnrichListingAgent(
  client: ZillowClient,
  listing: PropertyListing,
  log: RunContext['log'],
): Promise<void> {
  // Email is the scarce field — phone usually comes from the listing payload.
  // Skip only when BOTH phone and email are already known.
  if (listing.agentPhone && listing.agentEmail) return;
  if (!listing.agentName && !listing.brokerageName) return;
  try {
    const result = await enrichAgentContact(
      client,
      listing.agentName,
      listing.brokerageName,
      listing.city,
      listing.state,
    );
    if (result.phone && !listing.agentPhone) listing.agentPhone = result.phone;
    if (result.email && !listing.agentEmail) listing.agentEmail = result.email;
    if (result.website && !listing.agentUrl) listing.agentUrl = result.website;
    if (result.phone || result.email || result.website) {
      const contact = listing.agentContact ?? emptyAgentContact();
      contact.agentName = listing.agentName ?? contact.agentName;
      contact.brokerageName = listing.brokerageName ?? contact.brokerageName;
      if (result.phone && !contact.phone) contact.phone = result.phone;
      if (result.email && !contact.email) contact.email = result.email;
      if (result.website && !contact.website) contact.website = result.website;
      for (const [k, v] of Object.entries(result.socialMedia)) {
        if (v) (contact.socialMedia as Record<string, string | null>)[k] = v;
      }
      listing.agentContact = contact;
      log.info(`Added contacts for ${listing.agentName ?? listing.brokerageName}`);
    }
  } catch {
    // non-fatal
  }
}

const STATUS_MAP: Record<string, string> = {
  for_sale: '/homes/for_sale/',
  for_rent: '/homes/for_rent/',
  sold: '/homes/recently_sold/',
  pending: '/homes/pending/',
};

const SORT_MAP: Record<string, string> = {
  price_low: 'pricea',
  price_high: 'priced',
  days: 'days',
  newest: 'newest',
  relevant: 'days',
};

/**
 * Run the search feature.
 */
export async function runSearchFeature(
  input: ActorInput,
  client: ZillowClient,
  ctx: RunContext,
  state: RunState,
): Promise<void> {
  if (input.enableSearch === false) return;
  
  const locations = input.searchLocations?.length ? input.searchLocations : [];
  if (!locations.length) {
    ctx.log.warning('Search enabled but no searchLocations provided — skipping.');
    return;
  }

  ctx.log.info(
    `Search: ${locations.length} location(s), up to ${input.searchMaxResults ?? 20} results each`,
  );

  await mapWithConcurrency(locations, 3, async (location) => {
    if (!state.canContinue()) return;

    let collected = 0;
    const maxResults = Math.min(Math.max(input.searchMaxResults ?? 20, 1), 500);
    const pending: PropertyListing[] = [];

    // Build search URL
    const searchUrl = buildSearchUrl(location, input);
    ctx.log.info(`Searching: ${location}`);

    try {
      // Fetch search results page (warmup once, then parse cards)
      const html = await client.fetchHtml(searchUrl, {
        warmup: true,
      });

      // Parse search results
      const cards = parseSearchCards(html, 'search');
      ctx.log.info(`Found ${cards.length} results for ${location}`);

      // Process results
      for (const record of cards) {
        if (collected >= maxResults) break;
        if (!state.canContinue()) break;

        // Result-side criteria filters (price / beds / baths).
        if (!matchesSearchFilters(record, input)) continue;

        collected += 1;

        if (input.enablePropertyDetails !== false) {
          pending.push(record);
        } else {
          if (input.enableLeadDetails) {
            await maybeEnrichListingAgent(client, record, ctx.log);
          }
          const ok = await ctx.pushData(record, `search:${record.zpid}`);
          if (!ok) return;
        }
      }

      // Fetch details for pending properties
      if (pending.length && state.canContinue() && input.enablePropertyDetails !== false) {
        await mapWithConcurrency(pending, DETAIL_CONCURRENCY, async (base) => {
          if (!state.canContinue()) return;
          if (!base.zpid) {
            if (input.enableLeadDetails) {
              await maybeEnrichListingAgent(client, base, ctx.log);
            }
            const ok = await ctx.pushData(base, 'search:unknown');
            if (!ok) return;
            return;
          }
          try {
            const details = await fetchPropertyDetails(client, base.zpid);
            if (details) {
              mergeDetailsInto(base, details);
              base.source = 'search+details';
            }
          } catch {
            // Keep search card data even if enrichment fails
          }
          if (input.enableLeadDetails) {
            await maybeEnrichListingAgent(client, base, ctx.log);
          }
          const ok = await ctx.pushData(base, `search:${base.zpid}`);
          if (!ok) return;
        });
      }
    } catch (error) {
      if (error instanceof SpendingLimitReachedError) throw error;
      ctx.log.error(`Search for "${location}" could not be completed: ${safeErrorMessage(error)}`);
    }
  });
}

/** Heuristic: does this string look like a brokerage rather than a person's name? */
function looksLikeBrokerage(text: string): boolean {
  const lower = text.toLowerCase();
  return /\b(realty|realtors|real estate|properties|broker|brokerage|llc|l\.l\.c\.|inc|ltd|group|associates|partners|company|co\.)\b/.test(lower)
    || /\b(compass|keller williams|coldwell banker|century 21|re\/max|remax|berkshire|sotheby's?|corcoran|douglas elliman|engel &|exp realty|redfin|weichert|bhhs|home services)\b/.test(lower)
    || /\b team\b/.test(lower);
}

/** Result-side criteria filters (price / beds / baths). Null values never match a set filter. */
function matchesSearchFilters(listing: PropertyListing, input: ActorInput): boolean {
  const { searchMinPrice, searchMaxPrice, searchMinBeds, searchMaxBeds, searchMinBaths } = input;
  if (searchMinPrice != null && (listing.price == null || listing.price < searchMinPrice)) return false;
  if (searchMaxPrice != null && (listing.price == null || listing.price > searchMaxPrice)) return false;
  if (searchMinBeds != null && (listing.bedrooms == null || listing.bedrooms < searchMinBeds)) return false;
  if (searchMaxBeds != null && (listing.bedrooms == null || listing.bedrooms > searchMaxBeds)) return false;
  if (searchMinBaths != null && (listing.bathrooms == null || listing.bathrooms < searchMinBaths)) return false;
  return true;
}

/**
 * Build a Zillow search URL from location and filters.
 */
function buildSearchUrl(location: string, input: ActorInput): string {
  const baseUrl = 'https://www.zillow.com';
  const statusPath = STATUS_MAP[input.searchStatus ?? 'for_sale'] ?? STATUS_MAP.for_sale;

  // Zillow region-browse format: /homes/for_sale/Beverly-Hills-CA_rb/
  const slugLocation = location
    .replace(/,\s*/g, '-')
    .replace(/\s+/g, '-')
    .replace(/[^a-zA-Z0-9-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');

  return `${baseUrl}${statusPath}${slugLocation}_rb/`;
}

/**
 * Parse search results from Zillow HTML.
 */
function parseSearchCards(html: string, featureType: 'search'): PropertyListing[] {
  const $ = cheerio.load(html);
  const records: PropertyListing[] = [];

  // Zillow embeds search data in script tags
  const scriptData = extractSearchDataFromScripts($);
  if (scriptData && scriptData.searchResults) {
    const results = scriptData.searchResults as Record<string, any>[];
    for (const result of results) {
      const listing = emptyPropertyListing(featureType, 'search_card');
      
      // Map Zillow's listResults data to our type
      if (result.zpid) listing.zpid = String(result.zpid);
      if (result.address) listing.address = result.address;
      if (result.addressStreet) listing.streetAddress = result.addressStreet;
      if (result.addressCity) listing.city = result.addressCity;
      if (result.addressState) listing.state = result.addressState;
      if (result.addressZipcode) listing.zipCode = result.addressZipcode;
      if (result.unformattedPrice) listing.price = Number(result.unformattedPrice);
      else if (result.price) listing.price = parsePrice(String(result.price));
      if (result.beds != null) listing.bedrooms = Number(result.beds);
      if (result.baths != null) listing.bathrooms = Number(result.baths);
      if (result.area != null) listing.squareFeet = Number(result.area);
      if (result.imgSrc) listing.mainImage = result.imgSrc;
      if (result.detailUrl) listing.propertyUrl = result.detailUrl;
      if (result.statusType) listing.listingStatus = result.statusType;
      if (result.statusText) listing.propertyType = result.statusText;
      if (result.zestimate) listing.zestimate = Number(result.zestimate);
      if (result.brokerName) listing.brokerageName = result.brokerName;
      // Agent info from info6String — two known shapes:
      //   "Joshua Bonnan DRE # 02423511"       (CA: DRE license)
      //   "Listed by Jane Doe, Compass RE Texas, LLC" (TX and most other states)
      //   or just the agent name with brokerage in info3String.
      const agentInfo = String(result.info6String ?? '');
      if (agentInfo) {
        const listedBy = agentInfo.match(/^(?:Listed by|Courtesy of|Listing provided by)\s*:?\s*(.+)$/i);
        if (listedBy) {
          // "Jane Doe, Compass RE Texas, LLC" → name / brokerage
          const parts = listedBy[1].split(',').map((s) => s.trim()).filter(Boolean);
          if (parts.length >= 2) {
            if (!listing.agentName) listing.agentName = parts[0];
            if (!listing.brokerageName) listing.brokerageName = parts.slice(1).join(', ');
          } else if (parts.length === 1 && !looksLikeBrokerage(parts[0])) {
            if (!listing.agentName) listing.agentName = parts[0];
          }
        } else {
          // "Joshua Bonnan DRE # 02423511" or "Jane Doe — Agent" — name before license/role
          const nameMatch = agentInfo.match(/^(.+?)\s+(?:DRE|License #|Lic #|Broker)/i)
            ?? agentInfo.match(/^(.+?)(?:\s*[-–—]\s*(?:Agent|Realtor|Broker))?$/);
          if (nameMatch && !looksLikeBrokerage(nameMatch[1].trim())) {
            if (!listing.agentName) listing.agentName = nameMatch[1].trim();
          }
        }
      }
      // info3String sometimes holds the brokerage when info6 holds the agent
      if (!listing.brokerageName && result.info3String && looksLikeBrokerage(String(result.info3String))) {
        listing.brokerageName = String(result.info3String);
      }
      // Lat/long
      if (result.latLong) {
        listing.latitude = Number(result.latLong.latitude);
        listing.longitude = Number(result.latLong.longitude);
      }
      // Rich data from hdpData.homeInfo
      const homeInfo = result.hdpData?.homeInfo;
      if (homeInfo) {
        if (homeInfo.homeType) listing.propertyType = homeInfo.homeType;
        if (homeInfo.homeStatus) listing.listingStatus = homeInfo.homeStatus;
        if (homeInfo.daysOnZillow) listing.daysOnZillow = homeInfo.daysOnZillow;
        if (homeInfo.rentZestimate) listing.rentZestimate = homeInfo.rentZestimate;
        if (homeInfo.taxAssessedValue) listing.taxAssessedValue = homeInfo.taxAssessedValue;
        if (homeInfo.taxAnnualAmount) listing.taxAnnualAmount = homeInfo.taxAnnualAmount;
        if (homeInfo.lotAreaValue) listing.lotSize = homeInfo.lotAreaValue;
        if (homeInfo.lotAreaUnit) listing.lotSizeUnits = homeInfo.lotAreaUnit;
        if (homeInfo.yearBuilt) listing.yearBuilt = homeInfo.yearBuilt;
        if (homeInfo.yearRenovated) listing.yearRenovated = homeInfo.yearRenovated;
        if (homeInfo.stories) listing.stories = homeInfo.stories;
        if (homeInfo.numFloors) listing.floors = homeInfo.numFloors;
        if (homeInfo.roomCount) listing.rooms = homeInfo.roomCount;
        if (homeInfo.heating) listing.heating = String(homeInfo.heating);
        if (homeInfo.cooling) listing.cooling = String(homeInfo.cooling);
        if (homeInfo.parking) listing.parking = String(homeInfo.parking);
        if (homeInfo.garageSpaces != null) listing.garageSpaces = Number(homeInfo.garageSpaces);
        if (homeInfo.hasPool != null) listing.hasPool = Boolean(homeInfo.hasPool);
        if (homeInfo.hasView != null) listing.hasView = Boolean(homeInfo.hasView);
        if (homeInfo.hasWaterfront != null) listing.hasWaterfront = Boolean(homeInfo.hasWaterfront);
        if (homeInfo.isNewConstruction != null) listing.isNewConstruction = Boolean(homeInfo.isNewConstruction);
        if (homeInfo.isForeclosure != null) listing.isForeclosure = Boolean(homeInfo.isForeclosure);
        if (homeInfo.isAuction != null) listing.isAuction = Boolean(homeInfo.isAuction);
        if (homeInfo.isComingSoon != null) listing.isComingSoon = Boolean(homeInfo.isComingSoon);
        if (homeInfo.isForSaleByAgent != null) listing.isForSaleByAgent = Boolean(homeInfo.isForSaleByAgent);
        if (homeInfo.isForSaleByOwner != null) listing.isForSaleByOwner = Boolean(homeInfo.isForSaleByOwner);
        if (homeInfo.isPending != null) listing.isPending = Boolean(homeInfo.isPending);
        if (homeInfo.isBankOwned != null) listing.isBankOwned = Boolean(homeInfo.isBankOwned);
        if (homeInfo.isOpenHouse != null) listing.isOpenHouse = Boolean(homeInfo.isOpenHouse);
        if (homeInfo.hasVirtualTour != null) listing.isVirtualTour = Boolean(homeInfo.hasVirtualTour);
        if (homeInfo.has3DModel != null) listing.is3dHome = Boolean(homeInfo.has3DModel);
        if (homeInfo.priceChange) listing.priceChange = homeInfo.priceChange;
        if (homeInfo.originalPrice) listing.originalPrice = homeInfo.originalPrice;
        if (homeInfo.dateSold) listing.lastSoldDate = String(homeInfo.dateSold);
        if (homeInfo.lastSoldPrice) listing.lastSoldPrice = homeInfo.lastSoldPrice;
        // listing_sub_type flags
        const subType = homeInfo.listing_sub_type;
        if (subType) {
          if (subType.is_FSBA) listing.isForSaleByAgent = true;
          if (subType.is_FSBO) listing.isForSaleByOwner = true;
        }
      }

      // Build property URL if not provided
      if (!listing.propertyUrl && listing.zpid) {
        listing.propertyUrl = `https://www.zillow.com/homedetails/${listing.streetAddress?.replace(/\s+/g, '-')}-${listing.city}-${listing.state}-${listing.zipCode}/${listing.zpid}_zpid/`;
      }

      records.push(listing);
    }
  }

  // Fallback: Parse from HTML cards if no script data found
  if (records.length === 0) {
    $('article[data-test="property-card"], div[data-test="property-card"], li[class*="ListItem"]').each((_, el) => {
      const card = $(el);
      const listing = emptyPropertyListing(featureType, 'search_card');

      // Extract ZPID from link
      const link = card.find('a[href*="homedetails"], a[href*="_zpid"]').first().attr('href') || '';
      listing.zpid = extractZpid(link);
      
      // Extract address
      const address = card.find('[data-test="property-card-addr"], address').first().text().trim();
      if (address) {
        listing.address = address;
        listing.streetAddress = address;
      }

      // Extract price
      const priceText = card.find('[data-test="property-card-price"], span[class*="Price"]').first().text().trim();
      listing.price = parsePrice(priceText);

      // Extract beds/baths/sqft
      const detailsText = card.find('[data-test="property-card-details"], ul[class*="List"]').text();
      const bedsMatch = detailsText.match(/(\d+)\s*(?:bed|bd|bedroom)/i);
      const bathsMatch = detailsText.match(/(\d+(?:\.\d+)?)\s*(?:bath|ba|bathroom)/i);
      const sqftMatch = detailsText.match(/([\d,]+)\s*(?:sqft|sq\.?\s*ft)/i);

      if (bedsMatch) listing.bedrooms = parseInt(bedsMatch[1], 10);
      if (bathsMatch) listing.bathrooms = parseFloat(bathsMatch[1]);
      if (sqftMatch) listing.squareFeet = parseInt(sqftMatch[1].replace(/,/g, ''), 10);

      // Extract image
      const img = card.find('img').first().attr('src') || card.find('img').first().attr('data-src');
      if (img) listing.mainImage = img;

      // Extract URL
      if (listing.zpid) {
        listing.propertyUrl = `https://www.zillow.com/homedetails/${listing.zpid}_zpid/`;
      }

      if (listing.zpid || listing.address) {
        records.push(listing);
      }
    });
  }

  return records;
}

/**
 * Extract search data from script tags in Zillow HTML.
 */
function extractSearchDataFromScripts($: ReturnType<typeof cheerio.load>): Record<string, unknown> | null {
  // Zillow stores search data in __NEXT_DATA__ script tag
  const nextData = $('script#__NEXT_DATA__').html();
  if (nextData) {
    try {
      const data = JSON.parse(nextData);
      const pageProps = data?.props?.pageProps;

      // Try: pageProps.searchPageState.apiData.cat1.searchResults.listResults
      const apiData = pageProps?.searchPageState?.apiData ?? pageProps?.searchPageState;
      if (apiData?.cat1?.searchResults?.listResults) {
        return { searchResults: apiData.cat1.searchResults.listResults } as Record<string, unknown>;
      }

      // Try: pageProps.apiData.cat1.searchResults.listResults
      if (pageProps?.apiData?.cat1?.searchResults?.listResults) {
        return { searchResults: pageProps.apiData.cat1.searchResults.listResults } as Record<string, unknown>;
      }

      // Fallback: pageProps.searchResults
      if (pageProps?.searchResults) {
        return pageProps.searchResults as Record<string, unknown>;
      }
    } catch {
      // Ignore parse errors
    }
  }

  return null;
}

/**
 * Merge property details into a search result.
 */
function mergeDetailsInto(base: PropertyListing, details: PropertyListing): void {
  // Core fields
  if (details.zpid) base.zpid = details.zpid;
  if (details.address) base.address = details.address;
  if (details.streetAddress) base.streetAddress = details.streetAddress;
  if (details.city) base.city = details.city;
  if (details.state) base.state = details.state;
  if (details.zipCode) base.zipCode = details.zipCode;
  if (details.neighborhood) base.neighborhood = details.neighborhood;
  if (details.county) base.county = details.county;

  // Property details
  if (details.propertyType) base.propertyType = details.propertyType;
  if (details.propertySubType) base.propertySubType = details.propertySubType;
  if (details.listingType) base.listingType = details.listingType;
  if (details.listingStatus) base.listingStatus = details.listingStatus;
  if (details.homeStatus) base.homeStatus = details.homeStatus;

  // Pricing
  if (details.price) base.price = details.price;
  if (details.pricePerSqFt) base.pricePerSqFt = details.pricePerSqFt;
  if (details.zestimate) base.zestimate = details.zestimate;
  if (details.rentZestimate) base.rentZestimate = details.rentZestimate;
  if (details.originalPrice) base.originalPrice = details.originalPrice;
  if (details.priceChange) base.priceChange = details.priceChange;
  if (details.priceChangePercent) base.priceChangePercent = details.priceChangePercent;
  if (details.daysOnZillow) base.daysOnZillow = details.daysOnZillow;

  // Physical characteristics
  if (details.bedrooms) base.bedrooms = details.bedrooms;
  if (details.bathrooms) base.bathrooms = details.bathrooms;
  if (details.fullBathrooms) base.fullBathrooms = details.fullBathrooms;
  if (details.halfBathrooms) base.halfBathrooms = details.halfBathrooms;
  if (details.squareFeet) base.squareFeet = details.squareFeet;
  if (details.lotSize) base.lotSize = details.lotSize;
  if (details.lotSizeUnits) base.lotSizeUnits = details.lotSizeUnits;
  if (details.yearBuilt) base.yearBuilt = details.yearBuilt;
  if (details.yearRenovated) base.yearRenovated = details.yearRenovated;
  if (details.stories) base.stories = details.stories;
  if (details.rooms) base.rooms = details.rooms;
  if (details.floors) base.floors = details.floors;

  // Location
  if (details.latitude) base.latitude = details.latitude;
  if (details.longitude) base.longitude = details.longitude;
  if (details.timezone) base.timezone = details.timezone;
  if (details.walkScore) base.walkScore = details.walkScore;
  if (details.transitScore) base.transitScore = details.transitScore;
  if (details.bikeScore) base.bikeScore = details.bikeScore;

  // Features
  if (details.heating) base.heating = details.heating;
  if (details.cooling) base.cooling = details.cooling;
  if (details.parking) base.parking = details.parking;
  if (details.garageSpaces) base.garageSpaces = details.garageSpaces;
  if (details.hasPool !== null) base.hasPool = details.hasPool;
  if (details.hasView !== null) base.hasView = details.hasView;
  if (details.hasWaterfront !== null) base.hasWaterfront = details.hasWaterfront;
  if (details.isNewConstruction !== null) base.isNewConstruction = details.isNewConstruction;
  if (details.isForeclosure !== null) base.isForeclosure = details.isForeclosure;
  if (details.isAuction !== null) base.isAuction = details.isAuction;
  if (details.isComingSoon !== null) base.isComingSoon = details.isComingSoon;
  if (details.isForSaleByAgent !== null) base.isForSaleByAgent = details.isForSaleByAgent;
  if (details.isForSaleByOwner !== null) base.isForSaleByOwner = details.isForSaleByOwner;
  if (details.isPending !== null) base.isPending = details.isPending;
  if (details.isBankOwned !== null) base.isBankOwned = details.isBankOwned;
  if (details.isOpenHouse !== null) base.isOpenHouse = details.isOpenHouse;
  if (details.isVirtualTour !== null) base.isVirtualTour = details.isVirtualTour;
  if (details.is3dHome !== null) base.is3dHome = details.is3dHome;
  if (details.isHomeStage !== null) base.isHomeStage = details.isHomeStage;

  // Images
  if (details.mainImage) base.mainImage = details.mainImage;
  if (details.images.length) base.images = details.images;
  if (details.imageCount) base.imageCount = details.imageCount;

  // Schools
  if (details.schoolDistrict) base.schoolDistrict = details.schoolDistrict;
  if (details.elementarySchool) base.elementarySchool = details.elementarySchool;
  if (details.middleSchool) base.middleSchool = details.middleSchool;
  if (details.highSchool) base.highSchool = details.highSchool;
  if (details.schoolRating) base.schoolRating = details.schoolRating;
  if (details.schoolDistance) base.schoolDistance = details.schoolDistance;

  // Tax
  if (details.taxAssessedValue) base.taxAssessedValue = details.taxAssessedValue;
  if (details.taxAnnualAmount) base.taxAnnualAmount = details.taxAnnualAmount;
  if (details.taxYear) base.taxYear = details.taxYear;

  // HOA
  if (details.hoaFee) base.hoaFee = details.hoaFee;
  if (details.hoaFrequency) base.hoaFrequency = details.hoaFrequency;

  // Agent info
  if (details.agentId) base.agentId = details.agentId;
  if (details.agentName) base.agentName = details.agentName;
  if (details.agentPhone) base.agentPhone = details.agentPhone;
  if (details.agentEmail) base.agentEmail = details.agentEmail;
  if (details.agentUrl) base.agentUrl = details.agentUrl;
  if (details.brokerageName) base.brokerageName = details.brokerageName;

  // Description
  if (details.description) base.description = details.description;
  if (details.features.length) base.features = details.features;
  if (details.amenities.length) base.amenities = details.amenities;

  // History
  if (details.lastSoldDate) base.lastSoldDate = details.lastSoldDate;
  if (details.lastSoldPrice) base.lastSoldPrice = details.lastSoldPrice;
  if (details.previousListings.length) base.previousListings = details.previousListings;

  // Nearby sales
  if (details.nearbySales.length) base.nearbySales = details.nearbySales;

  // Agent contact
  if (details.agentContact) base.agentContact = details.agentContact;
}