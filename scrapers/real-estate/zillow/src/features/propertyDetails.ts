/**
 * Property details feature for Zillow scraper.
 * Fetches detailed property information from individual listing pages.
 */

import * as cheerio from 'cheerio';
import type { PropertyListing, PropertyHistoryEntry, NearbySale, RunContext } from '../types.js';
import { emptyPropertyListing } from '../types.js';
import type { ZillowClient } from '../utils/zillowClient.js';
import {
  extractZpid,
  parsePrice,
  parseNumber,
  cleanText,
  extractJsonFromScript,
  extractEmails,
  extractPhoneNumbers,
  extractSocialMedia,
} from '../utils/parse.js';
import { emptyAgentContact } from '../types.js';
import { normalizePhone } from '../utils/websiteContact.js';

/**
 * Fetch detailed property information by ZPID.
 */
export async function fetchPropertyDetails(
  client: ZillowClient,
  zpid: string,
): Promise<PropertyListing | null> {
  try {
    const url = `https://www.zillow.com/homedetails/_zpid/${zpid}_zpid/`;
    const html = await client.fetchHtml(url, { warmup: false });
    return parsePropertyDetails(html, zpid);
  } catch {
    return null;
  }
}

/**
 * Fetch property details by URL.
 */
export async function fetchPropertyDetailsByUrl(
  client: ZillowClient,
  url: string,
): Promise<PropertyListing | null> {
  try {
    const html = await client.fetchHtml(url, { warmup: false });
    const zpid = extractZpid(url);
    return parsePropertyDetails(html, zpid);
  } catch {
    return null;
  }
}

/**
 * Parse property details from Zillow HTML.
 */
function parsePropertyDetails(html: string, zpid: string | null): PropertyListing | null {
  const $ = cheerio.load(html);
  const listing = emptyPropertyListing('property_details', 'detail_page');

  // Extract data from script tags (Zillow stores most data in JSON)
  const scriptData = extractPropertyDataFromScripts($);
  
  if (scriptData) {
    // Map Zillow's data structure to our type
    mapZillowDataToProperty(scriptData, listing, zpid);
  }

  // Fallback: Parse from HTML if script data not found
  if (!listing.address) {
    parseFromHtml($, listing, zpid);
  }

  // Extract agent information
  const agentData = extractAgentFromPage($, html);
  if (agentData) {
    // Prefer values already parsed from the structured payload (attributionInfo)
    // over page-text regex extraction.
    if (!agentData.agentName && listing.agentName) agentData.agentName = listing.agentName;
    if (!agentData.phone && listing.agentPhone) agentData.phone = listing.agentPhone;
    if (!agentData.email && listing.agentEmail) agentData.email = listing.agentEmail;
    if (!agentData.brokerageName && listing.brokerageName) agentData.brokerageName = listing.brokerageName;
    if (!agentData.agentId && listing.agentId) agentData.agentId = listing.agentId;
    listing.agentContact = agentData;
  } else if (listing.agentName || listing.agentPhone || listing.agentEmail || listing.brokerageName) {
    // Build a minimal agentContact from structured data so the object is present
    const contact = emptyAgentContact();
    contact.agentName = listing.agentName;
    contact.phone = listing.agentPhone;
    if (listing.agentPhone) contact.phoneNumbers = [listing.agentPhone];
    contact.email = listing.agentEmail;
    contact.brokerageName = listing.brokerageName;
    contact.agentId = listing.agentId;
    contact.lastUpdated = new Date().toISOString();
    listing.agentContact = contact;
  }

  // Sync the flat fields so agentName/agentPhone/agentEmail are populated even
  // when only the structured agentContact object was found (and vice versa).
  if (listing.agentContact) {
    const agentData = listing.agentContact;
    if (!listing.agentName && agentData.agentName) listing.agentName = agentData.agentName;
    if (!listing.agentPhone && agentData.phone) listing.agentPhone = agentData.phone;
    if (!listing.agentEmail && agentData.email) listing.agentEmail = agentData.email;
    if (!listing.agentUrl && agentData.agentUrl) listing.agentUrl = agentData.agentUrl;
    if (!listing.agentId && agentData.agentId) listing.agentId = agentData.agentId;
    if (!listing.brokerageName && agentData.brokerageName) listing.brokerageName = agentData.brokerageName;
  }

  return listing;
}

/**
 * Extract property data from script tags.
 */
function extractPropertyDataFromScripts($: ReturnType<typeof cheerio.load>): Record<string, unknown> | null {
  // Try __NEXT_DATA__ first
  const nextDataScript = $('script#__NEXT_DATA__').html();
  if (nextDataScript) {
    try {
      const data = JSON.parse(nextDataScript);
      const pageProps = data?.props?.pageProps ?? {};
      if (pageProps.apiData) return pageProps.apiData;
      if (pageProps.property) return pageProps.property;

      // Current Zillow detail pages ship the property payload inside
      // componentProps.gdpClientCache — a stringified map of per-query JSON
      // blobs ({ "View...Query{...}": { property: {...}, showcase: {...} } }).
      const gdpRaw = (pageProps.componentProps as Record<string, unknown> | undefined)?.gdpClientCache;
      if (typeof gdpRaw === 'string' && gdpRaw.includes('"property"')) {
        try {
          const gdp = JSON.parse(gdpRaw) as Record<string, unknown>;
          for (const value of Object.values(gdp)) {
            if (!value || typeof value !== 'object') continue;
            const record = value as Record<string, unknown>;
            const property = record.property as Record<string, unknown> | undefined;
            if (property && (property.zpid || property.address)) {
              // Surface the showcase agent id (encoded profile id) for attribution
              const showcase = record.showcase as Record<string, unknown> | undefined;
              return {
                ...property,
                showcaseAgentId: showcase?.agentId ?? null,
              };
            }
          }
        } catch {
          // Fall through to legacy extraction
        }
      }
    } catch {
      // Continue to next method
    }
  }

  // Zillow commonly nests the payload one or two levels deep under a
  // "property" key (e.g. apiData.property, gdSearchVariant.property).
  const unwrapProperty = (data: Record<string, unknown>): Record<string, unknown> => {
    let current = data;
    for (let i = 0; i < 3; i++) {
      const next = current.property as Record<string, unknown> | undefined;
      if (next && typeof next === 'object' && (next.address || next.zpid)) current = next;
      else break;
    }
    return current;
  };

  // Try to find other script tags with property data
  const scripts = $('script').toArray();
  for (const script of scripts) {
    const content = $(script).html();
    if (!content) continue;

    // Look for property data patterns
    if (content.includes('"zpid"') && content.includes('"address"')) {
      try {
        // Try to extract JSON object
        const jsonMatch = content.match(/({[\s\S]*"zpid"[\s\S]*"address"[\s\S]*})/);
        if (jsonMatch) {
          const data = unwrapProperty(JSON.parse(jsonMatch[1]));
          if (data.zpid || data.address) return data;
        }
        // Some payloads only surface "property" after unwrapping
        const anyObjMatch = content.match(/({[\s\S]*"property"[\s\S]*})/);
        if (anyObjMatch) {
          const data = unwrapProperty(JSON.parse(anyObjMatch[1]));
          if (data.zpid) return data;
  }
      } catch {
        // Continue
      }
    }
  }

  return null;
}

/**
 * Map Zillow's data structure to our PropertyListing type.
 */
function mapZillowDataToProperty(
  data: Record<string, unknown>,
  listing: PropertyListing,
  zpid: string | null,
): void {
  // Basic info
  if (data.zpid) listing.zpid = String(data.zpid);
  else if (zpid) listing.zpid = zpid;

  // Address
  const address = data.address as Record<string, unknown> | undefined;
  if (address) {
    if (address.streetAddress) listing.streetAddress = String(address.streetAddress);
    if (address.city) listing.city = String(address.city);
    if (address.state) listing.state = String(address.state);
    if (address.zipcode) listing.zipCode = String(address.zipcode);
    if (address.neighborhoodRegion) {
      const neighborhood = address.neighborhoodRegion as Record<string, unknown>;
      if (neighborhood.name) listing.neighborhood = String(neighborhood.name);
    }
    if (address.county) listing.county = String(address.county);
    
    // Build full address
    if (listing.streetAddress && listing.city && listing.state && listing.zipCode) {
      listing.address = `${listing.streetAddress}, ${listing.city}, ${listing.state} ${listing.zipCode}`;
    }
  }

  // Property type
  if (data.homeType) listing.propertyType = String(data.homeType);
  if (data.homeStatus) listing.listingStatus = String(data.homeStatus);
  if (data.propertyTypeDimension) listing.propertySubType = String(data.propertyTypeDimension);

  // Pricing
  if (data.price) listing.price = Number(data.price);
  if (data.zestimate) listing.zestimate = Number(data.zestimate);
  if (data.rentZestimate) listing.rentZestimate = Number(data.rentZestimate);
  if (data.originalPrice) listing.originalPrice = Number(data.originalPrice);
  if (data.priceChange) listing.priceChange = Number(data.priceChange);
  if (data.priceChangeDate) {
    // Calculate price change percentage if possible
    if (listing.originalPrice && listing.price) {
      listing.priceChangePercent = Math.round(
        ((listing.price - listing.originalPrice) / listing.originalPrice) * 100
      );
    }
  }
  if (data.daysOnZillow) listing.daysOnZillow = Number(data.daysOnZillow);

  // Physical characteristics
  if (data.bedrooms) listing.bedrooms = Number(data.bedrooms);
  if (data.bathrooms) listing.bathrooms = Number(data.bathrooms);
  if (data.livingArea) listing.squareFeet = Number(data.livingArea);
  if (data.lotAreaValue) listing.lotSize = Number(data.lotAreaValue);
  if (data.lotAreaUnit) listing.lotSizeUnits = String(data.lotAreaUnit);
  if (data.yearBuilt) listing.yearBuilt = Number(data.yearBuilt);
  if (data.yearRenovated) listing.yearRenovated = Number(data.yearRenovated);
  if (data.stories) listing.stories = Number(data.stories);
  if (data.numFloors) listing.floors = Number(data.numFloors);
  if (data.roomCount) listing.rooms = Number(data.roomCount);

  // Location
  if (data.latitude) listing.latitude = Number(data.latitude);
  if (data.longitude) listing.longitude = Number(data.longitude);

  // Features
  if (data.heating) listing.heating = String(data.heating);
  if (data.cooling) listing.cooling = String(data.cooling);
  if (data.parking) listing.parking = String(data.parking);
  if (data.garageSpaces) listing.garageSpaces = Number(data.garageSpaces);
  if (data.hasPool !== undefined) listing.hasPool = Boolean(data.hasPool);
  if (data.hasView !== undefined) listing.hasView = Boolean(data.hasView);
  if (data.hasWaterfront !== undefined) listing.hasWaterfront = Boolean(data.hasWaterfront);
  if (data.isNewConstruction !== undefined) listing.isNewConstruction = Boolean(data.isNewConstruction);
  if (data.isForeclosure !== undefined) listing.isForeclosure = Boolean(data.isForeclosure);
  if (data.isAuction !== undefined) listing.isAuction = Boolean(data.isAuction);
  if (data.isComingSoon !== undefined) listing.isComingSoon = Boolean(data.isComingSoon);
  if (data.isForSaleByAgent !== undefined) listing.isForSaleByAgent = Boolean(data.isForSaleByAgent);
  if (data.isForSaleByOwner !== undefined) listing.isForSaleByOwner = Boolean(data.isForSaleByOwner);
  if (data.isPending !== undefined) listing.isPending = Boolean(data.isPending);
  if (data.isBankOwned !== undefined) listing.isBankOwned = Boolean(data.isBankOwned);
  if (data.isOpenHouse !== undefined) listing.isOpenHouse = Boolean(data.isOpenHouse);
  if (data.hasVirtualTour !== undefined) listing.isVirtualTour = Boolean(data.hasVirtualTour);
  if (data.has3DModel !== undefined) listing.is3dHome = Boolean(data.has3DModel);

  // Images
  if (data.imgSrc) listing.mainImage = String(data.imgSrc);
  if (data.images && Array.isArray(data.images)) {
    listing.images = data.images.map((img: unknown) => String(img));
    listing.imageCount = listing.images.length;
  }

  // Schools
  if (data.schoolDistrict) listing.schoolDistrict = String(data.schoolDistrict);
  if (data.schools && Array.isArray(data.schools)) {
    for (const school of data.schools) {
      const schoolData = school as Record<string, unknown>;
      if (schoolData.level === 'Elementary' && schoolData.name) {
        listing.elementarySchool = String(schoolData.name);
      } else if (schoolData.level === 'Middle' && schoolData.name) {
        listing.middleSchool = String(schoolData.name);
      } else if (schoolData.level === 'High' && schoolData.name) {
        listing.highSchool = String(schoolData.name);
      }
    }
  }

  // Tax
  if (data.taxAssessedValue) listing.taxAssessedValue = Number(data.taxAssessedValue);
  if (data.taxAnnualAmount) listing.taxAnnualAmount = Number(data.taxAnnualAmount);
  if (data.taxYear) listing.taxYear = Number(data.taxYear);

  // HOA
  if (data.monthlyHoaFee) {
    listing.hoaFee = Number(data.monthlyHoaFee);
    listing.hoaFrequency = 'Monthly';
  } else if (data.annualHoaFee) {
    listing.hoaFee = Number(data.annualHoaFee);
    listing.hoaFrequency = 'Annual';
  }

  // resoFacts — MLS fact dictionary (full/half bath breakdown)
  const resoFacts = data.resoFacts as Record<string, unknown> | undefined;
  if (resoFacts) {
    if (listing.fullBathrooms == null && resoFacts.bathroomsFull != null) listing.fullBathrooms = Number(resoFacts.bathroomsFull);
    if (listing.halfBathrooms == null && resoFacts.bathroomsHalf != null) listing.halfBathrooms = Number(resoFacts.bathroomsHalf);
  }

  // Neighborhood (top-level on the gdp payload)
  const neighborhoodRegion = data.neighborhoodRegion as Record<string, unknown> | undefined;
  if (!listing.neighborhood && neighborhoodRegion?.name) listing.neighborhood = String(neighborhoodRegion.name);

  // Agent info — multiple payload shapes across Zillow templates
  const agentSources: Record<string, unknown>[] = [];
  if (data.listingAgent) agentSources.push(data.listingAgent as Record<string, unknown>);
  if (data.listing_agent) agentSources.push(data.listing_agent as Record<string, unknown>);
  const attribution = data.attributionInfo as Record<string, unknown> | undefined;
  if (attribution?.listingAgent) agentSources.push(attribution.listingAgent as Record<string, unknown>);

  for (const agent of agentSources) {
    if (!agent) continue;
    if (!listing.agentName && agent.name) listing.agentName = String(agent.name);
    if (!listing.agentName && agent.displayName) listing.agentName = String(agent.displayName);
    if (!listing.agentId && agent.id) listing.agentId = String(agent.id);
    if (!listing.agentId && agent.agentId) listing.agentId = String(agent.agentId);
    if (!listing.agentPhone && agent.phoneNumber) listing.agentPhone = String(agent.phoneNumber);
    if (!listing.agentPhone && agent.phone) listing.agentPhone = String(agent.phone);
    if (!listing.agentEmail && agent.email) listing.agentEmail = String(agent.email);
    if (!listing.agentUrl && agent.profileUrl) listing.agentUrl = String(agent.profileUrl);
    if (!listing.agentUrl && agent.profileUrl && typeof agent.profileUrl === 'string' && agent.profileUrl.startsWith('/')) {
      listing.agentUrl = `https://www.zillow.com${agent.profileUrl}`;
    }
  }

  // attributionInfo — MLS-sourced agent identity (present on current pages;
  // carries the name for e.g. eXp-style listings, phone for most others)
  if (attribution) {
    if (!listing.agentName && attribution.agentName) listing.agentName = String(attribution.agentName);
    if (!listing.agentEmail && attribution.agentEmail) listing.agentEmail = String(attribution.agentEmail);
    if (!listing.agentPhone && attribution.agentPhoneNumber) {
      listing.agentPhone = normalizePhone(String(attribution.agentPhoneNumber)) ?? String(attribution.agentPhoneNumber);
    }
    if (!listing.agentPhone && attribution.listingAttributionContact) {
      const contact = String(attribution.listingAttributionContact);
      // listingAgentAttributionContact null + listingAttributionContact set means
      // the contact belongs to the listing/brokerage, not necessarily the agent.
      const normalized = normalizePhone(contact);
      if (normalized) listing.agentPhone = normalized;
    }
    if (!listing.brokerageName && attribution.brokerName) listing.brokerageName = String(attribution.brokerName);
    if (!listing.brokerageName && attribution.businessName) listing.brokerageName = String(attribution.businessName);
  }

  // Showcase listing: encoded agent profile id (name is client-rendered only)
  if (!listing.agentId && data.showcaseAgentId) listing.agentId = String(data.showcaseAgentId);

  // Brokerage — plus attributionInfo's businessName / brokerage name variants
  if (!listing.brokerageName && data.listingBrokerage) listing.brokerageName = String(data.listingBrokerage);
  if (!listing.brokerageName && data.brokerageName) listing.brokerageName = String(data.brokerageName);

  // Description
  if (data.description) listing.description = String(data.description);
  if (data.keyWords && Array.isArray(data.keyWords)) {
    listing.features = data.keyWords.map((k: unknown) => String(k));
  }
  if (data.amenities && Array.isArray(data.amenities)) {
    listing.amenities = data.amenities.map((a: unknown) => String(a));
  }

  // History
  if (data.dateSold) listing.lastSoldDate = String(data.dateSold);
  if (data.lastSoldPrice) listing.lastSoldPrice = Number(data.lastSoldPrice);
  
  if (data.priceHistory && Array.isArray(data.priceHistory)) {
    listing.previousListings = data.priceHistory.map((h: unknown) => {
      const entry = h as Record<string, unknown>;
      return {
        date: entry.time ? new Date(Number(entry.time) * 1000).toISOString() : null,
        event: entry.event ? String(entry.event) : null,
        price: entry.price ? Number(entry.price) : null,
        source: entry.source ? String(entry.source) : null,
      } as PropertyHistoryEntry;
    });
  }

  // Nearby sales
  if (data.nearbyHomes && Array.isArray(data.nearbyHomes)) {
    listing.nearbySales = data.nearbyHomes
      .filter((h: unknown) => {
        const home = h as Record<string, unknown>;
        return home.homeStatus === 'RECENTLY_SOLD';
      })
      .map((h: unknown) => {
        const home = h as Record<string, unknown>;
        return {
          address: home.address ? String(home.address) : null,
          price: home.price ? Number(home.price) : null,
          squareFeet: home.livingArea ? Number(home.livingArea) : null,
          pricePerSqFt: home.price && home.livingArea ? Math.round(Number(home.price) / Number(home.livingArea)) : null,
          bedrooms: home.bedrooms ? Number(home.bedrooms) : null,
          bathrooms: home.bathrooms ? Number(home.bathrooms) : null,
          yearBuilt: home.yearBuilt ? Number(home.yearBuilt) : null,
          distance: null,
          soldDate: home.dateSold ? String(home.dateSold) : null,
          propertyType: home.homeType ? String(home.homeType) : null,
        } as NearbySale;
      });
  }

  // Build property URL if not provided
  if (!listing.propertyUrl && listing.zpid) {
    const addressPart = listing.streetAddress
      ? listing.streetAddress.replace(/\s+/g, '-')
      : 'property';
    const cityPart = listing.city || 'unknown';
    const statePart = listing.state || 'unknown';
    const zipPart = listing.zipCode || '';
    listing.propertyUrl = `https://www.zillow.com/homedetails/${addressPart}-${cityPart}-${statePart}-${zipPart}/${listing.zpid}_zpid/`;
  }
}

/**
 * Parse property data from HTML elements as fallback.
 */
function parseFromHtml(
  $: ReturnType<typeof cheerio.load>,
  listing: PropertyListing,
  zpid: string | null,
): void {
  if (zpid) listing.zpid = zpid;

  // Address
  const address = $('[data-test="address"]').first().text().trim() ||
    $('h1[class*="address"]').first().text().trim();
  if (address) {
    listing.address = address;
    listing.streetAddress = address;
  }

  // Price
  const priceText = $('[data-test="price"]').first().text().trim() ||
    $('span[class*="price"]').first().text().trim();
  listing.price = parsePrice(priceText);

  // Beds/Baths/Sqft
  const detailsText = $('[data-test="bed-bath-sqft"]').text() ||
    $('[class*="bed-bath"]').text();
  
  const bedsMatch = detailsText.match(/(\d+)\s*(?:bed|bd|bedroom)/i);
  const bathsMatch = detailsText.match(/(\d+(?:\.\d+)?)\s*(?:bath|ba|bathroom)/i);
  const sqftMatch = detailsText.match(/([\d,]+)\s*(?:sqft|sq\.?\s*ft)/i);

  if (bedsMatch) listing.bedrooms = parseInt(bedsMatch[1], 10);
  if (bathsMatch) listing.bathrooms = parseFloat(bathsMatch[1]);
  if (sqftMatch) listing.squareFeet = parseInt(sqftMatch[1].replace(/,/g, ''), 10);

  // Description
  const description = $('[data-test="description"]').text().trim() ||
    $('[class*="description"]').first().text().trim();
  if (description) listing.description = description;

  // Images
  const images: string[] = [];
  $('[data-test="photo-strip"] img, [class*="gallery"] img').each((_, el) => {
    const src = $(el).attr('src') || $(el).attr('data-src');
    if (src) images.push(src);
  });
  if (images.length) {
    listing.images = images;
    listing.imageCount = images.length;
    if (!listing.mainImage) listing.mainImage = images[0];
  }

  // Agent info
  const agentName = $('[data-test="agent-name"]').first().text().trim() ||
    $('[class*="agent-name"]').first().text().trim();
  const agentPhone = $('[data-test="agent-phone"]').first().text().trim() ||
    $('[class*="agent-phone"]').first().text().trim();
  const agentEmail = $('[data-test="agent-email"]').first().attr('href')?.replace('mailto:', '') ||
    $('[class*="agent-email"]').first().attr('href')?.replace('mailto:', '');

  if (agentName) listing.agentName = agentName;
  if (agentPhone) listing.agentPhone = agentPhone;
  if (agentEmail) listing.agentEmail = agentEmail;

  // Brokerage
  const brokerage = $('[data-test="brokerage"]').first().text().trim() ||
    $('[class*="brokerage"]').first().text().trim();
  if (brokerage) listing.brokerageName = brokerage;

  // Build URL
  if (listing.zpid && !listing.propertyUrl) {
    listing.propertyUrl = `https://www.zillow.com/homedetails/${listing.zpid}_zpid/`;
  }
}

/**
 * Extract agent information from the property page.
 */
function extractAgentFromPage(
  $: ReturnType<typeof cheerio.load>,
  html: string,
): ReturnType<typeof emptyAgentContact> | null {
  const agent = emptyAgentContact();

  // Agent name — data-test first, then aria-label on the contact/dialog trigger
  // (Zillow moved the agent name into an aria-label like "Contact agent Jane Doe ..."
  // or "Show phone number for Jane Doe" on current markup).
  const agentName = $('[data-test="agent-name"]').first().text().trim() ||
    $('[class*="agent-profile"] [class*="name"]').first().text().trim() ||
    (() => {
      const fromAria = $('[aria-label*="Contact agent" i], [aria-label*="Show phone" i], [aria-label*="Listed by" i]')
        .first()
        .attr('aria-label');
      if (!fromAria) return '';
      return fromAria
        .replace(/^(?:Contact agent|Show phone number for|Listed by)\s*:?\s*/i, '')
        .replace(/\s*[-,].*$/, '')
        .trim();
    })();
  if (agentName) agent.agentName = agentName;

  // Agent URL
  const agentUrl = $('[data-test="agent-name"]').closest('a').attr('href') ||
    $('[class*="agent-profile"] a').first().attr('href');
  if (agentUrl) {
    agent.agentUrl = agentUrl.startsWith('http') ? agentUrl : `https://www.zillow.com${agentUrl}`;
    // Extract agent ID from URL
    const idMatch = agentUrl.match(/\/(\d{5,20})$/);
    if (idMatch) agent.agentId = idMatch[1];
  }

  // Agent phone — normalize through the strict NANP check; skip junk labels
  const agentPhoneRaw = $('[data-test="agent-phone"]').first().text().trim() ||
    $('[class*="agent-phone"]').first().text().trim();
  const agentPhone = agentPhoneRaw ? normalizePhone(agentPhoneRaw) : null;
  if (agentPhone) {
    agent.phone = agentPhone;
    agent.phoneNumbers = [agentPhone];
  }

  // Agent email
  const agentEmail = $('[data-test="agent-email"]').first().attr('href')?.replace('mailto:', '') ||
    $('[class*="agent-email"]').first().attr('href')?.replace('mailto:', '');
  if (agentEmail) agent.email = agentEmail;

  // Brokerage
  const brokerage = $('[data-test="brokerage"]').first().text().trim() ||
    $('[class*="brokerage"]').first().text().trim();
  if (brokerage) agent.brokerageName = brokerage;

  // Extract additional contact info from page content
  const pageText = $.text();
  const emails = extractEmails(pageText);
  const phones = extractPhoneNumbers(pageText);
  const socialMedia = extractSocialMedia(pageText);

  // Add found emails (if not already set)
  if (!agent.email && emails.length > 0) {
    agent.email = emails[0];
  }

  // Add found phones
  for (const phone of phones) {
    if (!agent.phoneNumbers.includes(phone)) {
      agent.phoneNumbers.push(phone);
    }
  }
  if (!agent.phone && agent.phoneNumbers.length > 0) {
    agent.phone = agent.phoneNumbers[0];
  }

  // Social media
  agent.socialMedia = {
    facebook: socialMedia.facebook,
    twitter: socialMedia.twitter,
    linkedin: socialMedia.linkedin,
    instagram: socialMedia.instagram,
    youtube: socialMedia.youtube,
    tiktok: socialMedia.tiktok,
    pinterest: socialMedia.pinterest,
  };

  // Only return if we have some data
  if (agent.agentName || agent.phone || agent.email) {
    agent.lastUpdated = new Date().toISOString();
    return agent;
  }

  return null;
}