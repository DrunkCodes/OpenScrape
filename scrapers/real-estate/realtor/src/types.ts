// ─── Input Types ───────────────────────────────────────────────────────────────

export type PropertyType = 'house' | 'condo' | 'townhouse' | 'land' | 'multi-family' | 'other';
export type ListingStatus = 'for-sale' | 'pending' | 'contingent' | 'sold' | 'for-rent';
export type AgentType = 'agent' | 'broker' | 'team';
export type SortOption = 'relevant' | 'price-asc' | 'price-desc' | 'newest' | 'beds' | 'sqft' | 'lot-size';
export type AgentSortOption = 'relevant' | 'reviews' | 'transactions' | 'experience' | 'price-range';

export interface ActorInput {
    enablePropertySearch?: boolean;
    enablePropertyDetails?: boolean;
    enableAgentSearch?: boolean;
    enableAgentDetails?: boolean;
    enableMarketData?: boolean;

    propertySearch?: PropertySearchInput;
    propertyDetails?: PropertyDetailInput;
    agentSearch?: AgentSearchInput;
    agentDetails?: AgentDetailInput;
    marketData?: MarketDataInput;

    maxItems?: number;
}

export interface PropertySearchInput {
    location?: string;
    zipCode?: string;
    propertyType?: PropertyType[];
    minPrice?: number;
    maxPrice?: number;
    minBeds?: number;
    maxBeds?: number;
    minBaths?: number;
    maxBaths?: number;
    minSqft?: number;
    maxSqft?: number;
    daysOnMarket?: number;
    yearBuiltMin?: number;
    yearBuiltMax?: number;
    hasPool?: boolean;
    hasGarage?: boolean;
    status?: ListingStatus[];
    sortBy?: SortOption;
    page?: number;
    perPage?: number;
    maxResults?: number;
}

export interface PropertyDetailInput {
    propertyId?: string;
    url?: string;
    includeComparables?: boolean;
    includeTaxHistory?: boolean;
    includePriceHistory?: boolean;
}

export interface AgentSearchInput {
    location?: string;
    zipCode?: string;
    name?: string;
    agentType?: AgentType[];
    language?: string;
    sortBy?: AgentSortOption;
    page?: number;
    perPage?: number;
    maxResults?: number;
}

export interface AgentDetailInput {
    agentId?: string;
    url?: string;
    includeListings?: boolean;
    includeReviews?: boolean;
    enrichContacts?: boolean;
}

export interface MarketDataInput {
    location?: string;
    zipCode?: string;
    propertyType?: PropertyType;
}

// ─── Output Types ──────────────────────────────────────────────────────────────

export interface PropertyResult {
    featureType: 'property_search' | 'property_details';
    propertyId: string;
    address: PropertyAddress;
    price: number;
    propertyType: PropertyType;
    status: ListingStatus;
    beds: number;
    baths: number;
    sqft: number;
    lotSize?: number;
    yearBuilt?: number;
    daysOnMarket?: number;
    description?: string;
    images: string[];
    thumbnail?: string;
    url: string;
    listingAgent?: AgentSummary;
    brokerage?: string;
    mlsNumber?: string;
    scrapedAt: string;
}

export interface PropertyAddress {
    street: string;
    city: string;
    state: string;
    zipCode: string;
    county?: string;
    lat?: number;
    lng?: number;
    formatted?: string;
}

export interface PropertyDetail extends PropertyResult {
    taxHistory?: TaxRecord[];
    priceHistory?: PriceRecord[];
    schools?: SchoolInfo[];
    walkScore?: number;
    transitScore?: number;
    bikeScore?: number;
    utilities?: string[];
    heating?: string;
    cooling?: string;
    parking?: string;
    hoaFee?: number;
    lastSold?: { date: string; price: number };
}

export interface TaxRecord {
    year: number;
    amount: number;
    assessedValue?: number;
    marketValue?: number;
}

export interface PriceRecord {
    date: string;
    price: number;
    event: string;
}

export interface SchoolInfo {
    name: string;
    level: 'elementary' | 'middle' | 'high' | 'other';
    rating?: number;
    grades?: string;
    distance?: number;
}

export interface AgentSummary {
    agentId: string;
    name: string;
    photo?: string;
    phone?: string;
    url: string;
    brokerage?: string;
    rating?: number;
    reviewCount?: number;
}

export interface AgentBase {
    agentId: string;
    name: string;
    firstName?: string;
    lastName?: string;
    title?: string;
    photo?: string;
    phone?: string;
    url: string;
    brokerage?: string;
    rating?: number;
    reviewCount?: number;
    languages?: string[];
    specializations?: string[];
    experience?: number;
    transactionCount?: number;
    serviceAreas?: string[];
    about?: string;
    scrapedAt: string;
}

export interface AgentResult extends AgentBase {
    featureType: 'agent_search';
    agentId: string;
    name: string;
    firstName?: string;
    lastName?: string;
    title?: string;
    photo?: string;
    phone?: string;
    url: string;
    brokerage?: string;
    rating?: number;
    reviewCount?: number;
    languages?: string[];
    specializations?: string[];
    experience?: number;
    transactionCount?: number;
    serviceAreas?: string[];
    about?: string;
    email?: string;
    website?: string;
    licenseNumber?: string;
    socialMedia?: SocialMedia;
    scrapedAt: string;
}

export interface SocialMedia {
    facebook?: string;
    twitter?: string;
    linkedin?: string;
    instagram?: string;
    youtube?: string;
    website?: string;
}

export interface MarketDataResult {
    featureType: 'market_data';
    location: string;
    medianPrice: number;
    averagePrice: number;
    pricePerSqft: number;
    totalListings: number;
    newListings: number;
    pendingSales: number;
    closedSales: number;
    medianDaysOnMarket: number;
    inventory: number;
    scrapedAt: string;
}

export interface AgentDetail extends AgentBase {
    featureType: 'agent_details';
    email?: string;
    website?: string;
    licenseNumber?: string;
    socialMedia?: SocialMedia;
}

export type DatasetRecord = PropertyResult | PropertyDetail | AgentResult | AgentDetail | MarketDataResult;

// ─── Run Context ──────────────────────────────────────────────────────────────

export interface RunContext {
    pushData: (record: Record<string, unknown>, dedupeKey?: string) => Promise<void>;
    log: {
        info: (message: string) => void;
        warning: (message: string) => void;
        error: (message: string) => void;
    };
}

export interface NormalizedInput {
    enablePropertySearch: boolean;
    enablePropertyDetails: boolean;
    enableAgentSearch: boolean;
    enableAgentDetails: boolean;
    enableMarketData: boolean;

    propertySearch: PropertySearchInput;
    propertyDetails: PropertyDetailInput;
    agentSearch: AgentSearchInput;
    agentDetails: AgentDetailInput;
    marketData: MarketDataInput;

    maxItems: number;
}