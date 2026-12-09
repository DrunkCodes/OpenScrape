/**
 * Zillow Custom Scraper - Type Definitions
 * 
 * Comprehensive types for Zillow scraping operations including
 * property search, details, agent information, and contact extraction.
 */

export type FeatureType =
  | 'search'
  | 'property_details'
  | 'agent_details'
  | 'nearby_sales'
  | 'property_history'
  | 'scrape_by_url';

export type PropertyStatus = 'for_sale' | 'for_rent' | 'sold' | 'pending' | 'all';
export type PropertyType = 'house' | 'condo' | 'townhouse' | 'apartment' | 'land' | 'all';
export type SortOrder = 'price_low' | 'price_high' | 'days' | 'newest' | 'relevant';

/** Webhook delivery format for real-time record pushes. */
export type WebhookFormat = 'json' | 'slack';

/** Apify proxy configuration from the input UI. */
export interface ProxyConfigurationInput {
  useApifyProxy?: boolean;
  apifyProxyGroups?: string[];
  apifyProxyCountry?: string;
  proxyUrls?: string[];
}

export interface ActorInput {
  // Search configuration
  enableSearch?: boolean;
  searchLocations?: string[];
  searchStatus?: PropertyStatus;
  searchPropertyType?: PropertyType;
  searchMaxResults?: number;
  searchSort?: SortOrder;
  searchMinPrice?: number | null;
  searchMaxPrice?: number | null;
  searchMinBeds?: number | null;
  searchMaxBeds?: number | null;
  searchMinBaths?: number | null;
  searchMaxBaths?: number | null;
  searchSqftMin?: number;
  searchSqftMax?: number;
  searchKeywords?: string[];

  // Property details
  enablePropertyDetails?: boolean;
  propertyUrls?: string[];
  propertyIds?: string[];

  // Agent details
  enableAgentDetails?: boolean;
  agentIds?: string[];
  agentUrls?: string[];

  // Lead details (contact enrichment — added when available, never a filter)
  enableLeadDetails?: boolean;

  // Nearby sales
  enableNearbySales?: boolean;
  nearbySalesRadius?: number;

  // Property history
  enablePropertyHistory?: boolean;

  // General settings
  maxItems?: number;
  webhookUrl?: string;
  webhookFormat?: WebhookFormat;
  proxyConfiguration?: ProxyConfigurationInput;
}

/** Fully normalized input handed to the feature runners. */
export interface NormalizedInput {
  enableSearch: boolean;
  searchLocations: string[];
  searchStatus: PropertyStatus;
  searchMaxResults: number;
  searchMinPrice: number | null;
  searchMaxPrice: number | null;
  searchMinBeds: number | null;
  searchMaxBeds: number | null;
  searchMinBaths: number | null;

  enablePropertyDetails: boolean;
  propertyUrls: string[];
  propertyIds: string[];

  enableAgentDetails: boolean;
  agentUrls: string[];
  agentIds: string[];

  enableLeadDetails: boolean;

  maxItems: number;
  webhookUrl: string;
  webhookFormat: WebhookFormat;
}

/**
 * Agent/Realtor contact information
 */
export interface AgentContact {
  // Identification
  agentId: string | null;
  agentName: string | null;
  agentTitle: string | null;
  agentUrl: string | null;
  profileImageUrl: string | null;

  // Contact information
  email: string | null;
  phone: string | null;
  phoneNumbers: string[];
  fax: string | null;

  // Digital presence
  website: string | null;
  socialMedia: {
    facebook: string | null;
    twitter: string | null;
    linkedin: string | null;
    instagram: string | null;
    youtube: string | null;
    tiktok: string | null;
    pinterest: string | null;
  };

  // Professional details
  licenseNumber: string | null;
  licenseState: string | null;
  licenseExpiration: string | null;
  yearsExperience: number | null;

  // Company/Brokerage
  brokerageName: string | null;
  brokerageUrl: string | null;
  brokeragePhone: string | null;
  brokerageAddress: string | null;

  // Location/Service area
  serviceAreas: string[];
  officeAddress: string | null;
  officeCity: string | null;
  officeState: string | null;
  officeZip: string | null;

  // Performance metrics
  recentSales: number | null;
  activeListings: number | null;
  averageRating: number | null;
  reviewCount: number | null;
  specializations: string[];
  languages: string[];

  // Metadata
  lastUpdated: string | null;
}

/**
 * Property listing record with rich data points
 */
export interface PropertyListing {
  // Core identification
  zpid: string | null;
  propertyUrl: string | null;
  address: string | null;
  streetAddress: string | null;
  city: string | null;
  state: string | null;
  zipCode: string | null;
  neighborhood: string | null;
  county: string | null;

  // Property type and status
  propertyType: string | null;
  propertySubType: string | null;
  listingType: string | null;
  listingStatus: string | null;
  homeStatus: string | null;

  // Pricing
  price: number | null;
  pricePerSqFt: number | null;
  zestimate: number | null;
  rentZestimate: number | null;
  originalPrice: number | null;
  priceChange: number | null;
  priceChangePercent: number | null;
  daysOnZillow: number | null;

  // Physical characteristics
  bedrooms: number | null;
  bathrooms: number | null;
  fullBathrooms: number | null;
  halfBathrooms: number | null;
  squareFeet: number | null;
  lotSize: number | null;
  lotSizeUnits: string | null;
  yearBuilt: number | null;
  yearRenovated: number | null;
  stories: number | null;
  rooms: number | null;
  floors: number | null;

  // Location details
  latitude: number | null;
  longitude: number | null;
  timezone: string | null;
  walkScore: number | null;
  transitScore: number | null;
  bikeScore: number | null;

  // Features and amenities
  heating: string | null;
  cooling: string | null;
  parking: string | null;
  garageSpaces: number | null;
  hasPool: boolean | null;
  hasView: boolean | null;
  hasWaterfront: boolean | null;
  isNewConstruction: boolean | null;
  isForeclosure: boolean | null;
  isAuction: boolean | null;
  isComingSoon: boolean | null;
  isForSaleByAgent: boolean | null;
  isForSaleByOwner: boolean | null;
  isPending: boolean | null;
  isBankOwned: boolean | null;
  isOpenHouse: boolean | null;
  isVirtualTour: boolean | null;
  is3dHome: boolean | null;
  isHomeStage: boolean | null;

  // Images
  mainImage: string | null;
  images: string[];
  imageCount: number | null;

  // School information
  schoolDistrict: string | null;
  elementarySchool: string | null;
  middleSchool: string | null;
  highSchool: string | null;
  schoolRating: number | null;
  schoolDistance: number | null;

  // Tax information
  taxAssessedValue: number | null;
  taxAnnualAmount: number | null;
  taxYear: number | null;

  // HOA information
  hoaFee: number | null;
  hoaFrequency: string | null;

  // Agent information (denormalized for convenience)
  agentId: string | null;
  agentName: string | null;
  agentPhone: string | null;
  agentEmail: string | null;
  agentUrl: string | null;
  brokerageName: string | null;

  // Description and features
  description: string | null;
  features: string[];
  amenities: string[];

  // History
  lastSoldDate: string | null;
  lastSoldPrice: number | null;
  previousListings: PropertyHistoryEntry[];

  // Nearby sales (if enabled)
  nearbySales: NearbySale[];

  // Contact details (if enabled)
  agentContact: AgentContact | null;

  // Metadata
  featureType: FeatureType;
  source: string;
  scrapedAt: string;
}

/**
 * Property history entry
 */
export interface PropertyHistoryEntry {
  date: string | null;
  event: string | null;
  price: number | null;
  source: string | null;
}

/**
 * Nearby sale record
 */
export interface NearbySale {
  address: string | null;
  price: number | null;
  squareFeet: number | null;
  pricePerSqFt: number | null;
  bedrooms: number | null;
  bathrooms: number | null;
  yearBuilt: number | null;
  distance: number | null;
  soldDate: string | null;
  propertyType: string | null;
}

/**
 * Dataset record type
 */
export type DatasetRecord = PropertyListing | AgentContact;

/**
 * Run context for features
 */
export interface RunContext {
  pushData: (record: DatasetRecord, dedupeKey?: string) => Promise<boolean>;
  log: {
    info: (msg: string) => void;
    warning: (msg: string) => void;
    error: (msg: string) => void;
  };
}

/**
 * Run actor result — written to the OUTPUT key-value store.
 */
export interface RunActorResult {
  totalPushed: number;
  enabledFeatures: string[];
  errors: string[];
  spendingLimitReached: boolean;
  paywall: PaywallSummary;
  finishedAt: string;
}

/** Local run options understood by localMain.ts (not part of platform input). */
export interface LocalRunOptions {
  useProxy?: boolean;
  outputFile?: string;
}

/** Paywall transparency object exposed in the run's OUTPUT/summary. */
export interface PaywallSummary {
  /** False when the platform pay-status env vars are absent (local dev). */
  detected: boolean;
  /** True when the user is on a paid Apify plan. */
  isPaying: boolean;
  /** The user's pricing tier, when known. */
  pricingTier: string | null;
  /** True when the run was stopped with no results (block mode). */
  blocked: boolean;
  /** True when the free-sample cap applied to this run. */
  limited: boolean;
  /** `limit` or `block`. */
  mode: string;
  /** Configured free-tier cap (null when no cap is in force). */
  freeTierMaxItems: number | null;
}

/**
 * Create an empty property listing with null values
 */
export function emptyPropertyListing(featureType: FeatureType, source: string): PropertyListing {
  return {
    zpid: null,
    propertyUrl: null,
    address: null,
    streetAddress: null,
    city: null,
    state: null,
    zipCode: null,
    neighborhood: null,
    county: null,
    propertyType: null,
    propertySubType: null,
    listingType: null,
    listingStatus: null,
    homeStatus: null,
    price: null,
    pricePerSqFt: null,
    zestimate: null,
    rentZestimate: null,
    originalPrice: null,
    priceChange: null,
    priceChangePercent: null,
    daysOnZillow: null,
    bedrooms: null,
    bathrooms: null,
    fullBathrooms: null,
    halfBathrooms: null,
    squareFeet: null,
    lotSize: null,
    lotSizeUnits: null,
    yearBuilt: null,
    yearRenovated: null,
    stories: null,
    rooms: null,
    floors: null,
    latitude: null,
    longitude: null,
    timezone: null,
    walkScore: null,
    transitScore: null,
    bikeScore: null,
    heating: null,
    cooling: null,
    parking: null,
    garageSpaces: null,
    hasPool: null,
    hasView: null,
    hasWaterfront: null,
    isNewConstruction: null,
    isForeclosure: null,
    isAuction: null,
    isComingSoon: null,
    isForSaleByAgent: null,
    isForSaleByOwner: null,
    isPending: null,
    isBankOwned: null,
    isOpenHouse: null,
    isVirtualTour: null,
    is3dHome: null,
    isHomeStage: null,
    mainImage: null,
    images: [],
    imageCount: null,
    schoolDistrict: null,
    elementarySchool: null,
    middleSchool: null,
    highSchool: null,
    schoolRating: null,
    schoolDistance: null,
    taxAssessedValue: null,
    taxAnnualAmount: null,
    taxYear: null,
    hoaFee: null,
    hoaFrequency: null,
    agentId: null,
    agentName: null,
    agentPhone: null,
    agentEmail: null,
    agentUrl: null,
    brokerageName: null,
    description: null,
    features: [],
    amenities: [],
    lastSoldDate: null,
    lastSoldPrice: null,
    previousListings: [],
    nearbySales: [],
    agentContact: null,
    featureType,
    source,
    scrapedAt: new Date().toISOString(),
  };
}

/**
 * Create an empty agent contact with null values
 */
export function emptyAgentContact(): AgentContact {
  return {
    agentId: null,
    agentName: null,
    agentTitle: null,
    agentUrl: null,
    profileImageUrl: null,
    email: null,
    phone: null,
    phoneNumbers: [],
    fax: null,
    website: null,
    socialMedia: {
      facebook: null,
      twitter: null,
      linkedin: null,
      instagram: null,
      youtube: null,
      tiktok: null,
      pinterest: null,
    },
    licenseNumber: null,
    licenseState: null,
    licenseExpiration: null,
    yearsExperience: null,
    brokerageName: null,
    brokerageUrl: null,
    brokeragePhone: null,
    brokerageAddress: null,
    serviceAreas: [],
    officeAddress: null,
    officeCity: null,
    officeState: null,
    officeZip: null,
    recentSales: null,
    activeListings: null,
    averageRating: null,
    reviewCount: null,
    specializations: [],
    languages: [],
    lastUpdated: null,
  };
}