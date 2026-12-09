/**
 * normalize.ts — turn any partial EnrichInput into a fully resolved NormalizedSeed.
 *
 * Responsibilities:
 *  - Resolve options (depth budgets, proxy, flags) with defaults.
 *  - Parse person / company / location seeds (including NLP-lite query parsing).
 *  - Infer mode (auto/person/company/business_local), entity type, and seed strength.
 *  - Build distinctive brand tokens + industry tokens.
 *
 * Pure and unit-testable — no HTTP.
 */
import {
  EnrichInput,
  EnrichOptions,
  EnrichmentResult,
  Mode,
  EntityType,
  NormalizedSeed,
  ParsedCompany,
  ParsedLocation,
  ParsedPerson,
  ParsedSignals,
  ResolvedOptions,
  ResolvedProxy,
  SeedStrength,
} from './types.js';
import {
  GENERIC_BRAND_WORDS,
  TITLE_GENERIC,
  PLATFORM_WORDS,
  INDUSTRY_KEYWORDS,
  STATE_CODES,
  STATE_NAMES,
  COMPANY_HINT_RE,
  SERVICE_NOUN_RE,
  NEIGHBORHOOD_PREFIXES,
} from './lists.js';

export const DEPTH_DEFAULTS: Record<string, { maxMs: number; maxHttpRequests: number }> = {
  fast: { maxMs: 15_000, maxHttpRequests: 10 },
  standard: { maxMs: 28_000, maxHttpRequests: 16 },
  deep: { maxMs: 45_000, maxHttpRequests: 40 },
};

/* ------------------------------------------------------------------ */
/* Options                                                             */
/* ------------------------------------------------------------------ */

export function resolveOptions(input: EnrichInput): ResolvedOptions {
  const o = input.options ?? {};
  const depth = o.depth ?? 'standard';
  const base = DEPTH_DEFAULTS[depth] ?? { maxMs: 20_000, maxHttpRequests: 25 };
  const mode: Mode = o.mode ?? 'auto';
  const proxy = resolveProxy(o.proxy ?? null);
  return {
    mode,
    depth,
    maxMs: o.maxMs ?? base.maxMs,
    maxHttpRequests: o.maxHttpRequests ?? base.maxHttpRequests,
    languages: o.languages ?? ['en'],
    preferCountry: o.preferCountry ?? null,
    includeSocials: o.includeSocials ?? true,
    includeEmployees: o.includeEmployees ?? false,
    verifyEmails: o.verifyEmails ?? true,
    allowEmailPatternGuess: o.allowEmailPatternGuess ?? false,
    proxy,
  };
}

function resolveProxy(p: EnrichOptions['proxy'] | null | undefined): ResolvedProxy | null {
  if (!p) return null;
  const host = (p.host ?? '').trim();
  if (!host) return null;
  const port = Number(p.port ?? 0) || 0;
  if (!port) return null;
  return {
    host,
    port,
    username: (p.username ?? '').trim(),
    password: p.password ?? '',
    country: (p.country ?? 'us').trim(),
    poolSize: Math.max(1, Number(p.poolSize ?? 4) || 4),
  };
}

/* ------------------------------------------------------------------ */
/* Field coercion                                                      */
/* ------------------------------------------------------------------ */

function s(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const t = String(v).trim();
  return t === '' ? null : t;
}

/* ------------------------------------------------------------------ */
/* Person parsing                                                      */
/* ------------------------------------------------------------------ */

export function splitFullName(fullName: string): { firstName: string; lastName: string } {
  const tokens = fullName.trim().split(/\s+/).filter(Boolean);
  const first = tokens[0] ?? '';
  const last = tokens.length > 1 ? (tokens[tokens.length - 1] ?? '') : '';
  return { firstName: first, lastName: last };
}

export function parsePerson(p: EnrichInput['person']): ParsedPerson {
  let fullName = s(p?.fullName);
  let firstName = s(p?.firstName);
  let lastName = s(p?.lastName);
  if (fullName) {
    const split = splitFullName(fullName);
    firstName = firstName ?? (split.firstName || null);
    lastName = lastName ?? (split.lastName || null);
  } else if (firstName && lastName) {
    fullName = `${firstName} ${lastName}`;
  }
  const nameTokens = [firstName, lastName].filter((t): t is string => !!t)
    .flatMap((t) => t.toLowerCase().split(/[^a-z]+/).filter(Boolean));
  const weak = !lastName;
  return {
    fullName,
    firstName,
    lastName,
    title: s(p?.title),
    emailHint: s(p?.emailHint),
    nameTokens: [...new Set(nameTokens)],
    weak,
  };
}

/* ------------------------------------------------------------------ */
/* Location parsing                                                    */
/* ------------------------------------------------------------------ */

const STATE_CODE_RE = new RegExp(`\\b(${Array.from(STATE_CODES).join('|')})\\b`, 'i');
const IN_CITY_RE = /\b(?:in|near|around|downtown|based in|located in)\s+([A-Z][a-zA-Z.'-]{1,30}(?:\s[A-Z][a-zA-Z.'-]{1,30})?)\b/;

/** The trailing capitalized phrase right before `endIndex` ("…near Austin, TX" → "Austin"). */
function trailingCityBefore(text: string, endIndex: number): string | null {
  const before = text.slice(0, endIndex);
  const tokens = before.split(/\s+/).filter(Boolean);
  const caps: string[] = [];
  for (let i = tokens.length - 1; i >= 0; i--) {
    const t = tokens[i] ?? '';
    if (/^[A-Z][a-zA-Z.'-]*$/.test(t) && !['In', 'Near', 'Around', 'At', 'Based', 'Located', 'And', 'The', 'Of'].includes(t)) {
      caps.unshift(t);
    } else {
      break;
    }
  }
  return caps.length > 0 ? caps.join(' ') : null;
}

export function parseLocation(
  seed: { city?: string | null; state?: string | null; country?: string | null; postalCode?: string | null; raw?: string | null } | null | undefined,
  query: string | null,
): ParsedLocation {
  const city = s(seed?.city);
  const state = s(seed?.state);
  const country = s(seed?.country);
  const postalCode = s(seed?.postalCode);
  const raw = s(seed?.raw);

  if (city || state || country || postalCode || raw) {
    return { city, state, country, postalCode, raw: raw ?? (city || state ? [city, state].filter(Boolean).join(', ') : null) };
  }

  // Try to extract from free text.
  const text = (query ?? '').trim();
  if (!text) return { city: null, state: null, country: null, postalCode: null, raw: null };

  let exCity: string | null = null;
  let exState: string | null = null;

  // "City, ST" — capture the trailing capitalized phrase right before the comma
  // (so "Treehouse near Austin, TX" yields Austin, not the whole phrase).
  const commaState = text.match(/,\s*([A-Z]{2})\b/);
  if (commaState) {
    exState = (commaState[1] ?? '').toUpperCase();
    exCity = trailingCityBefore(text, commaState.index ?? text.length);
  }

  // State name spelled out.
  const lower = text.toLowerCase();
  for (const [name, code] of Object.entries(STATE_NAMES)) {
    const nameMatch = new RegExp(`\\b${name}\\b`, 'i').exec(lower);
    if (nameMatch) {
      if (!exState) {
        exState = code;
        if (!exCity && nameMatch.index !== undefined && /,\s*$/.test(text.slice(0, nameMatch.index))) {
          // "Austin, Texas" — city sits right before the comma.
          exCity = trailingCityBefore(text, nameMatch.index);
        }
      }
      if (!exCity) {
        const m = IN_CITY_RE.exec(text);
        if (m) exCity = m[1]?.trim() ?? null;
      }
      break;
    }
  }

  // Bare "City, ST" already handled; try "in City" otherwise.
  if (!exCity) {
    const m = IN_CITY_RE.exec(text);
    if (m) {
      exCity = m[1]?.trim() ?? null;
      // Normalize neighborhood prefixes: "East Austin" → "Austin".
      const parts = (exCity ?? '').split(/\s+/);
      if (parts.length >= 2 && NEIGHBORHOOD_PREFIXES.has((parts[0] ?? '').toLowerCase())) {
        exCity = parts.slice(1).join(' ');
      }
    }
  }

  // Lone state code anywhere in text.
  if (!exState) {
    const m = text.match(STATE_CODE_RE);
    if (m) exState = m[1]?.toUpperCase() ?? null;
  }

  const outCity = exCity;
  const outState = exState;
  if (!outCity && !outState) return { city: null, state: null, country: null, postalCode: null, raw: null };
  return {
    city: outCity,
    state: outState,
    country,
    postalCode,
    raw: [outCity, outState].filter(Boolean).join(', ') || null,
  };
}

/* ------------------------------------------------------------------ */
/* Brand tokens                                                        */
/* ------------------------------------------------------------------ */

/**
 * Distinctive brand tokens: lowercase alnum tokens of length ≥ 3, with generic
 * business words removed. "Acme Roofing LLC" → ["acme", "roofing"].
 */
export function brandTokens(brand: string | null | undefined): string[] {
  if (!brand) return [];
  const raw = brand.toLowerCase().replace(/[^a-z0-9]+/g, ' ').split(' ').filter(Boolean);
  const tokens: string[] = [];
  for (const t of raw) {
    if (t.length < 3) continue;
    if (GENERIC_BRAND_WORDS.has(t)) continue;
    tokens.push(t);
  }
  return [...new Set(tokens)];
}

/** True when the brand has no distinctive tokens (e.g. "The Company"). */
export function brandIsGeneric(brand: string | null): boolean {
  return brandTokens(brand).length === 0;
}

/** Industry tokens derived from explicit industry or from the brand string. */
export function industryTokens(industry: string | null | undefined, brand: string | null | undefined): string[] {
  const out: string[] = [];
  const add = (cat: string) => {
    const words = INDUSTRY_KEYWORDS[cat];
    if (words) out.push(...words);
  };
  const text = `${industry ?? ''} ${brand ?? ''}`.toLowerCase();
  for (const cat of Object.keys(INDUSTRY_KEYWORDS)) {
    const words = INDUSTRY_KEYWORDS[cat] ?? [];
    for (const w of words) {
      if (text.includes(w)) {
        add(cat);
        break;
      }
    }
  }
  return [...new Set(out)];
}

/* ------------------------------------------------------------------ */
/* Query parsing (NLP-lite)                                            */
/* ------------------------------------------------------------------ */

export function isGenericTitleWord(word: string): boolean {
  return TITLE_GENERIC.has(word.toLowerCase()) || PLATFORM_WORDS.has(word.toLowerCase());
}

/**
 * Best-effort classification of a free-text query into seed parts.
 * Returns partial person/company/location that the caller merges in.
 */
export function parseQuery(
  query: string,
): { person?: Partial<ParsedPerson>; companyName?: string | null; location?: ParsedLocation; note: string } {
  const cleaned = query.replace(/\s+/g, ' ').trim();
  if (!cleaned) return { note: 'empty query' };

  const location = parseLocation(null, cleaned);
  // Remove location words so they don't pollute name/brand extraction.
  let rest = cleaned;
  if (location.city) rest = rest.replace(new RegExp(`\\b${escapeRe(location.city)}\\b`, 'gi'), ' ');
  if (location.state) rest = rest.replace(new RegExp(`\\b${escapeRe(location.state)}\\b`, 'i'), ' ');
  // Also strip spelled-out state names ("Jane Doe Austin Texas").
  for (const [name] of Object.entries(STATE_NAMES)) {
    rest = rest.replace(new RegExp(`\\b${name}\\b`, 'gi'), ' ');
  }
  // Strip neighborhood prefixes ("East Austin").
  rest = rest.replace(/\b(?:east|west|north|south|downtown|midtown|uptown)\s+[A-Z][a-z]+\b/gi, ' ');

  // Remove platform/generic-title words.
  const words = rest.split(/\s+/).filter(Boolean).map((w) => w.replace(/[^A-Za-z0-9'-]/g, ''));
  const meaningful = words.filter((w) => {
    const lw = w.toLowerCase();
    return !isGenericTitleWord(w) && !PLATFORM_WORDS.has(lw) && lw.length >= 2;
  });

  const joined = meaningful.join(' ');
  const hasCompanyHint = COMPANY_HINT_RE.test(joined) || SERVICE_NOUN_RE.test(joined);
  const capitalized = meaningful.filter((w) => /^[A-Z][a-z]/.test(w) || /^[A-Z]{2,}$/.test(w));

  if (hasCompanyHint) {
    // Company-ish: "Acme Roofing", "Smith & Sons LLC", "Austin Pest Control"
    return { companyName: meaningful.join(' ') || null, location, note: 'query → company (suffix/service word)' };
  }

  if (capitalized.length >= 2) {
    // Person-ish: "Jane Doe Austin" — first two capitalized tokens are the name,
    // leftover capitalized words are location leftovers (state names stripped above).
    const firstName = capitalized[0] ?? null;
    const lastName = capitalized[1] ?? null;
    const person: Partial<ParsedPerson> = {
      firstName,
      lastName: firstName === lastName ? null : lastName,
      weak: firstName === lastName || !lastName,
    };
    if (firstName && lastName && firstName !== lastName) {
      person.fullName = `${firstName} ${lastName}`;
    }
    return { person, companyName: null, location, note: 'query → person (two capitalized tokens)' };
  }

  if (capitalized.length === 1) {
    const first = capitalized[0] ?? null;
    return { person: { firstName: first, weak: true }, companyName: null, location, note: 'query → person (first name only, weak)' };
  }

  return { location, note: 'query → no strong person/company signal' };
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/* ------------------------------------------------------------------ */
/* Mode / strength inference                                           */
/* ------------------------------------------------------------------ */

export function inferMode(
  optsMode: Mode,
  person: ParsedPerson,
  companyName: string | null,
  location: ParsedLocation,
  listingTitle: string | null,
): Mode {
  if (optsMode !== 'auto') return optsMode;
  if (companyName && !person.firstName) return location.city || location.state ? 'business_local' : 'company';
  if (companyName && person.firstName) return person.weak ? 'business_local' : 'person';
  if (person.firstName) return 'person';
  // Listing-title-only seed with multi-word non-generic brand.
  const titleTokens = brandTokens(listingTitle);
  if (titleTokens.length >= 2) return location.city ? 'business_local' : 'company';
  return 'unknown' as Mode;
}

export function computeSeedStrength(
  mode: Mode,
  person: ParsedPerson,
  companyName: string | null,
  brand: string | null,
): SeedStrength {
  if (mode === 'person') {
    if (!person.lastName) return 'weak'; // first-name only — Airbnb lesson
    if (companyName && !brandIsGeneric(companyName)) return 'strong';
    return 'medium';
  }
  if (mode === 'company' || mode === 'business_local') {
    if (companyName && !brandIsGeneric(companyName)) return 'strong';
    if (brand && !brandIsGeneric(brand)) return 'medium';
    return 'weak';
  }
  return 'weak';
}

/* ------------------------------------------------------------------ */
/* Main entry                                                          */
/* ------------------------------------------------------------------ */

export function normalizeInput(input: EnrichInput): NormalizedSeed {
  const options = resolveOptions(input);
  const q = s(input.query);

  // Seed-level person/company/location.
  const seedPerson = parsePerson(input.person ?? null);
  const seedCompany: ParsedCompany = {
    name: s(input.company?.name),
    domainHint: s(input.company?.domainHint),
    industry: s(input.company?.industry),
    registrationId: s(input.company?.registrationId),
  };
  const seedLocation = parseLocation(input.location ?? null, q);

  // Query-level extras (merged only where the seed didn't already provide).
  let parseNote: string | null = null;
  if (q && (!seedPerson.firstName || (!seedCompany.name && !seedPerson.firstName))) {
    const parsed = parseQuery(q);
    parseNote = parsed.note;
    if (!seedPerson.firstName && parsed.person?.firstName) {
      seedPerson.firstName = parsed.person.firstName;
      seedPerson.lastName = seedPerson.lastName ?? parsed.person.lastName ?? null;
      if (parsed.person.fullName && !seedPerson.fullName) seedPerson.fullName = parsed.person.fullName;
      if (parsed.person.weak !== undefined) seedPerson.weak = parsed.person.weak;
      seedPerson.nameTokens = [seedPerson.firstName, seedPerson.lastName]
        .filter((t): t is string => !!t)
        .flatMap((t) => t.toLowerCase().split(/[^a-z]+/).filter(Boolean));
      seedPerson.nameTokens = [...new Set(seedPerson.nameTokens)];
    }
    if (!seedCompany.name && parsed.companyName) seedCompany.name = parsed.companyName;
    if (!seedLocation.city && parsed.location?.city) {
      seedLocation.city = parsed.location.city;
      seedLocation.state = seedLocation.state ?? parsed.location.state;
      seedLocation.raw = parsed.location.raw;
    }
  }

  const signals = parseSignals(input.signals ?? null, q);

  // Brand: company name wins; else query-derived brand (business modes); else listing title.
  let brand: string | null = seedCompany.name;
  if (!brand && (options.mode === 'company' || options.mode === 'business_local' || options.mode === 'auto')) {
    if (q && !seedPerson.firstName) {
      const cleaned = q
        .replace(new RegExp(`\\b${escapeRe(seedLocation.city ?? '__none__')}\\b`, 'gi'), ' ')
        .replace(/\b[A-Z]{2}\b/g, ' ')
        .replace(/\b(?:east|west|north|south|downtown|midtown|uptown)\s+[A-Z][a-z]+\b/gi, ' ');
      const words = cleaned.split(/\s+/).filter((w) => {
        const lw = w.toLowerCase();
        return !isGenericTitleWord(w) && lw.length >= 2 && !['the', 'a', 'an', 'and', 'of'].includes(lw);
      });
      const candidate = words.join(' ');
      if (candidate.length >= 3) brand = candidate;
    }
  }
  if (!brand && signals.listingTitle) {
    // Multi-word listing-title brand (only counts if not fully generic).
    // Filter property/platform words so "Treehouse on Congress" never becomes a brand.
    const titleTokens = brandTokens(signals.listingTitle).filter(
      (t) => !TITLE_GENERIC.has(t) && !PLATFORM_WORDS.has(t),
    );
    if (titleTokens.length >= 2) brand = titleTokens.join(' ');
  }

  // Propagate company.domainHint into signals.websiteHint so verify + ranking use it.
  if (seedCompany.domainHint && !signals.websiteHint) {
    signals.websiteHint = seedCompany.domainHint;
  }

  const mode = inferMode(options.mode, seedPerson, seedCompany.name, seedLocation, signals.listingTitle);
  const bTokens = brandTokens(brand);
  const seedStrength = computeSeedStrength(mode, seedPerson, seedCompany.name, brand);
  const entityType: EntityType =
    mode === 'company' ? 'company' : mode === 'business_local' ? 'business' : mode === 'person' ? 'person' : 'unknown';

  return {
    mode,
    depth: options.depth,
    seedStrength,
    entityType,
    person: seedPerson,
    company: seedCompany,
    location: seedLocation,
    signals,
    brand,
    brandTokens: bTokens,
    industryTokens: industryTokens(seedCompany.industry, brand),
    options,
    parseNote,
  };
}

export function parseSignals(sig: EnrichInput['signals'], query: string | null = null): ParsedSignals {
  const socialHints = Array.isArray(sig?.socialHints) ? sig.socialHints.filter((x): x is string => !!x) : [];
  const keywords = Array.isArray(sig?.keywords) ? sig.keywords.filter((x): x is string => !!x) : [];
  const parts = [
    query,
    s(sig?.description),
    s(sig?.listingTitle),
    keywords.join(' '),
    socialHints.join(' '),
  ].filter(Boolean);
  return {
    sourcePlatform: s(sig?.sourcePlatform),
    sourceUrl: s(sig?.sourceUrl),
    listingTitle: s(sig?.listingTitle),
    phoneHint: s(sig?.phoneHint),
    websiteHint: s(sig?.websiteHint),
    socialHints,
    keywords,
    description: s(sig?.description),
    allText: parts.join(' '),
  };
}

/* ------------------------------------------------------------------ */
/* Empty result helper                                                 */
/* ------------------------------------------------------------------ */

export function emptyResult(seed: NormalizedSeed, fingerprint: string, errors: string[] = []): EnrichmentResult {
  return {
    inputFingerprint: fingerprint,
    entityType: seed.entityType,
    status: errors.length ? 'error' : 'empty',
    durationMs: 0,
    httpRequests: 0,
    person: {
      fullName: seed.person.fullName,
      firstName: seed.person.firstName,
      lastName: seed.person.lastName,
      title: seed.person.title,
      location: seed.location.raw,
    },
    company: {
      name: seed.company.name ?? seed.brand,
      legalName: null,
      industry: seed.company.industry,
      employeeRange: null,
      description: null,
    },
    website: null,
    websiteDomain: null,
    websiteConfidence: null,
    websiteScore: null,
    emails: [],
    email: null,
    phones: [],
    phone: null,
    socials: { linkedin: null, facebook: null, instagram: null, twitter: null, youtube: null, yelp: null, tiktok: null },
    addresses: [],
    otherUrls: [],
    confidence: { overall: 'low', identityMatch: 0, contactQuality: 0 },
    evidence: [],
    enrichmentSource: [],
    enrichmentErrors: errors,
    strategiesRun: [],
    strategiesSkipped: [],
    scrapedAt: new Date().toISOString(),
  };
}
