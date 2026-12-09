/**
 * Public + internal contracts for the Lead Enrichment Engine.
 *
 * The public input/output schema follows docs/scraper-agent-prompts/LEAD_ENRICHMENT.md.
 * Everything here is plain data — no logic.
 */

export type Confidence = 'high' | 'medium' | 'low';
export type EntityType = 'person' | 'company' | 'business' | 'unknown';
export type Status = 'enriched' | 'partial' | 'empty' | 'error';
export type Mode = 'auto' | 'person' | 'company' | 'business_local';
export type Depth = 'fast' | 'standard' | 'deep';
export type SeedStrength = 'strong' | 'medium' | 'weak';

/* ------------------------------------------------------------------ */
/* Public input                                                        */
/* ------------------------------------------------------------------ */

export interface ProxyOptions {
  host?: string | null;
  /** Port can arrive as a string ("10000") — normalized to number. */
  port?: string | number | null;
  username?: string | null;
  password?: string | null;
  /** Proxy country code, e.g. "us". */
  country?: string | null;
  poolSize?: number | null;
}

export interface EnrichOptions {
  mode?: Mode | null;
  depth?: Depth | null;
  maxMs?: number | null;
  maxHttpRequests?: number | null;
  languages?: string[] | null;
  preferCountry?: string | null;
  includeSocials?: boolean | null;
  includeEmployees?: boolean | null;
  verifyEmails?: boolean | null;
  allowEmailPatternGuess?: boolean | null;
  proxy?: ProxyOptions | null;
}

export interface PersonSeed {
  fullName?: string | null;
  firstName?: string | null;
  lastName?: string | null;
  title?: string | null;
  emailHint?: string | null;
}

export interface CompanySeed {
  name?: string | null;
  domainHint?: string | null;
  industry?: string | null;
  registrationId?: string | null;
}

export interface LocationSeed {
  city?: string | null;
  state?: string | null;
  country?: string | null;
  postalCode?: string | null;
  raw?: string | null;
}

export interface SignalsSeed {
  sourcePlatform?: string | null;
  sourceUrl?: string | null;
  listingTitle?: string | null;
  phoneHint?: string | null;
  websiteHint?: string | null;
  socialHints?: string[] | null;
  keywords?: string[] | null;
  description?: string | null;
}

/** Anything partial is acceptable — the engine normalizes inside. */
export interface EnrichInput {
  query?: string | null;
  person?: PersonSeed | null;
  company?: CompanySeed | null;
  location?: LocationSeed | null;
  signals?: SignalsSeed | null;
  options?: EnrichOptions | null;
}

export interface ResolvedProxy {
  host: string;
  port: number;
  username: string;
  password: string;
  country: string;
  poolSize: number;
}

export interface ResolvedOptions {
  mode: Mode;
  depth: Depth;
  maxMs: number;
  maxHttpRequests: number;
  languages: string[];
  preferCountry: string | null;
  includeSocials: boolean;
  includeEmployees: boolean;
  verifyEmails: boolean;
  allowEmailPatternGuess: boolean;
  proxy: ResolvedProxy | null;
}

/* ------------------------------------------------------------------ */
/* Public output                                                       */
/* ------------------------------------------------------------------ */

export interface Evidence {
  field: string;
  value: string;
  source: string;
  score?: number | null;
  snippet?: string | null;
  url?: string | null;
}

export interface EmailContact {
  value: string;
  type: 'generic' | 'person' | 'unknown';
  confidence: Confidence;
  source: string;
  /** Optional page where the contact was found (provenance for evidence). */
  pageUrl?: string | null;
}

export interface PhoneContact {
  value: string;
  type: 'main' | 'mobile' | 'fax' | 'unknown';
  confidence: Confidence;
  source: string;
  /** Optional page where the contact was found (provenance for evidence). */
  pageUrl?: string | null;
}

export interface PersonInfo {
  fullName: string | null;
  firstName: string | null;
  lastName: string | null;
  title: string | null;
  location: string | null;
}

export interface CompanyInfo {
  name: string | null;
  legalName: string | null;
  industry: string | null;
  employeeRange: string | null;
  description: string | null;
}

export interface Socials {
  linkedin: string | null;
  facebook: string | null;
  instagram: string | null;
  twitter: string | null;
  youtube: string | null;
  yelp: string | null;
  tiktok: string | null;
}

export interface ConfidenceReport {
  overall: Confidence;
  identityMatch: number;
  contactQuality: number;
}

export interface EnrichmentResult {
  inputFingerprint: string;
  entityType: EntityType;
  status: Status;
  durationMs: number;
  httpRequests: number;
  person: PersonInfo;
  company: CompanyInfo;
  website: string | null;
  websiteDomain: string | null;
  websiteConfidence: Confidence | null;
  websiteScore: number | null;
  emails: EmailContact[];
  email: string | null;
  phones: PhoneContact[];
  phone: string | null;
  socials: Socials;
  addresses: string[];
  otherUrls: string[];
  confidence: ConfidenceReport;
  evidence: Evidence[];
  enrichmentSource: string[];
  enrichmentErrors: string[];
  strategiesRun: string[];
  strategiesSkipped: string[];
  scrapedAt: string;
  /** True when served from cache — not part of the wire contract, informational only. */
  cached?: boolean;
}

/* ------------------------------------------------------------------ */
/* Internal contracts                                                  */
/* ------------------------------------------------------------------ */

export interface SearchResult {
  url: string;
  domain: string | null;
  title: string;
  snippet: string;
}

export interface DomainCandidate {
  domain: string;
  url: string;
  /** Where the candidate came from: clearbit | serp | domain_guess | source_page | website_hint */
  source: string;
  /** String-level (pre-fetch) score used for ranking verification order. */
  quickScore: number;
  title?: string;
  snippet?: string;
}

export interface ProfileCandidate {
  platform: keyof Socials | 'other';
  url: string;
  source: string;
}

export interface RawEmail {
  value: string;
  type: 'generic' | 'person' | 'unknown';
  confidence: Confidence;
  source: string;
  pageUrl?: string | null;
}

export interface RawPhone {
  value: string;
  type: 'main' | 'mobile' | 'fax' | 'unknown';
  confidence: Confidence;
  source: string;
  pageUrl?: string | null;
}

export interface VerifiedDomain {
  domain: string;
  url: string;
  score: number;
  accepted: boolean;
  signals: string[];
  title: string | null;
  snippet: string | null;
  personScore: number;
  personNameFound: boolean;
  textSample: string;
  /** Where the candidate originated (clearbit/serp/domain_guess/…). */
  domainSource?: string;
}

export interface CrawlContactExtract {
  emails: RawEmail[];
  phones: RawPhone[];
  profiles: ProfileCandidate[];
  addresses: string[];
  orgName: string | null;
  orgDescription: string | null;
}

export interface ParsedPerson {
  fullName: string | null;
  firstName: string | null;
  lastName: string | null;
  title: string | null;
  emailHint: string | null;
  nameTokens: string[];
  /** Weak when first-name only. */
  weak: boolean;
}

export interface ParsedCompany {
  name: string | null;
  domainHint: string | null;
  industry: string | null;
  registrationId: string | null;
}

export interface ParsedLocation {
  city: string | null;
  state: string | null;
  country: string | null;
  postalCode: string | null;
  raw: string | null;
}

export interface ParsedSignals {
  sourcePlatform: string | null;
  sourceUrl: string | null;
  listingTitle: string | null;
  phoneHint: string | null;
  websiteHint: string | null;
  socialHints: string[];
  keywords: string[];
  description: string | null;
  /** All free text combined, for inline extraction. */
  allText: string;
}

/** Fully normalized seed used by every strategy. */
export interface NormalizedSeed {
  mode: Mode;
  depth: Depth;
  seedStrength: SeedStrength;
  entityType: EntityType;
  person: ParsedPerson;
  company: ParsedCompany;
  location: ParsedLocation;
  signals: ParsedSignals;
  /** Primary brand string (company name, or best-guess brand from listing/query). */
  brand: string | null;
  /** Distinctive tokens of the brand (generic words removed). */
  brandTokens: string[];
  /** Industry tokens derived from company.industry or brand (e.g. ["roofing"]). */
  industryTokens: string[];
  options: ResolvedOptions;
  parseNote: string | null;
}

/** Accumulator shared across pipeline stages. */
export interface CandidatePool {
  domains: DomainCandidate[];
  profiles: ProfileCandidate[];
  emails: RawEmail[];
  phones: RawPhone[];
  addresses: string[];
  verified: VerifiedDomain[];
  accepted: VerifiedDomain | null;
  crawledUrls: string[];
  strategyEvents: string[];
  errors: string[];
  /** Strategies that were intentionally skipped for this seed (provenance). */
  strategiesSkipped: string[];
}
