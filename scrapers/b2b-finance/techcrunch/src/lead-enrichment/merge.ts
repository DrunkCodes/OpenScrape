/**
 * merge.ts — Stage 5 fusion: turn the accumulated candidate pool into the
 * public EnrichmentResult. Dedupes contacts, ranks by confidence, builds
 * evidence[] and provenance.
 */
import {
  CandidatePool,
  EmailContact,
  EnrichmentResult,
  Evidence,
  NormalizedSeed,
  PhoneContact,
  ProfileCandidate,
  RawEmail,
  RawPhone,
  Socials,
} from './types.js';
import { confRank, computeConfidence, websiteConfidenceFromScore } from './score.js';
import { normalizePhone } from './verify/phoneNormalize.js';

const EMAIL_SOURCE_PRIORITY: Record<string, number> = {
  website_crawl: 4,
  source_page: 3,
  source_page_mailto: 3,
  inline: 2,
  serp_snippet: 1,
  pattern_guess: 0,
};

const MAX_EVIDENCE = 24;

export interface BuildArgs {
  seed: NormalizedSeed;
  pool: CandidatePool;
  fingerprint: string;
  durationMs: number;
  httpRequests: number;
}

export function buildResult(args: BuildArgs): EnrichmentResult {
  const { seed, pool, fingerprint, durationMs, httpRequests } = args;
  const accepted = pool.accepted;

  const website = accepted ? accepted.url : null;
  const websiteDomain = accepted ? accepted.domain : null;
  const websiteScore = accepted ? accepted.score : null;
  const websiteConfidence = accepted ? websiteConfidenceFromScore(accepted.score) : null;

  const emails = dedupeEmails(pool.emails);
  const email = pickBestEmail(emails, seed);

  const phones = dedupePhones(pool.phones);
  const phone = phones.length > 0 ? (phones[0]?.value ?? null) : null;

  const socials = buildSocials(pool.profiles, seed);
  const addresses = [...new Set(pool.addresses)].slice(0, 5);

  const companyName = seed.company.name ?? seed.brand ?? null;

  // --- Evidence ------------------------------------------------------------
  const evidence: Evidence[] = [];
  if (accepted) {
    evidence.push({
      field: 'website',
      value: website as string,
      source: `${accepted.domainSource ?? 'verify'}+domain_verify`,
      score: accepted.score,
      snippet: accepted.snippet ?? accepted.title ?? truncateSnippet(accepted.textSample),
      url: accepted.url,
    });
  }
  for (const e of emails.slice(0, 6)) {
    evidence.push({ field: 'email', value: e.value, source: e.source, score: confRank(e.confidence) * 30, snippet: e.pageUrl ?? undefined, url: e.pageUrl ?? undefined });
  }
  for (const p of phones.slice(0, 4)) {
    evidence.push({ field: 'phone', value: p.value, source: p.source, score: confRank(p.confidence) * 30, snippet: p.pageUrl ?? undefined, url: p.pageUrl ?? undefined });
  }
  for (const [platform, url] of Object.entries(socials)) {
    if (url) evidence.push({ field: `social:${platform}`, value: url, source: profileSource(pool.profiles, url), score: 25, url });
  }
  const evidenceSlice = evidence.slice(0, MAX_EVIDENCE);

  const enrichmentSource = unique([...evidenceSlice.map((e) => e.source), ...pool.strategyEvents])
    .filter((s) => s && !s.startsWith('serp:') && !s.startsWith('verify:'));
  const strategiesRun = unique(pool.strategyEvents);

  const status = computeStatus(pool, emails, phones, socials);
  const identityScore = accepted?.score ?? (emails.length || phones.length ? 40 : 0);
  const confidence = computeConfidence({ identityScore, emails, phones, socials });

  return {
    inputFingerprint: fingerprint,
    entityType: seed.entityType,
    status,
    durationMs,
    httpRequests,
    person: {
      fullName: seed.person.fullName,
      firstName: seed.person.firstName,
      lastName: seed.person.lastName,
      title: seed.person.title,
      location: seed.location.raw,
    },
    company: {
      name: companyName,
      legalName: null,
      industry: seed.company.industry ?? (seed.industryTokens[0] ?? null),
      employeeRange: null,
      description: null,
    },
    website,
    websiteDomain,
    websiteConfidence,
    websiteScore,
    emails,
    email,
    phones,
    phone,
    socials,
    addresses,
    otherUrls: buildOtherUrls(pool, seed),
    confidence,
    evidence: evidenceSlice,
    enrichmentSource,
    enrichmentErrors: pool.errors,
    strategiesRun,
    strategiesSkipped: pool.strategiesSkipped,
    scrapedAt: new Date().toISOString(),
  };
}

/* ------------------------------------------------------------------ */

function dedupeEmails(raw: RawEmail[]): EmailContact[] {
  const map = new Map<string, RawEmail>();
  for (const e of raw) {
    const key = e.value.toLowerCase();
    const prev = map.get(key);
    const better =
      !prev ||
      confRank(e.confidence) > confRank(prev.confidence) ||
      (confRank(e.confidence) === confRank(prev.confidence) &&
        (EMAIL_SOURCE_PRIORITY[e.source] ?? 0) > (EMAIL_SOURCE_PRIORITY[prev.source] ?? 0));
    if (better) map.set(key, e);
  }
  return Array.from(map.values())
    .sort((a, b) => confRank(b.confidence) - confRank(a.confidence) || (EMAIL_SOURCE_PRIORITY[b.source] ?? 0) - (EMAIL_SOURCE_PRIORITY[a.source] ?? 0))
    .map(({ value, type, confidence, source, pageUrl }) => ({ value, type, confidence, source, pageUrl }));
}

function dedupePhones(raw: RawPhone[]): PhoneContact[] {
  // Dedupe by canonical digits so "(512) 555-0100" and "+1 (512) 555-0100"
  // collapse into one contact (best confidence wins).
  const map = new Map<string, RawPhone>();
  for (const p of raw) {
    const key = normalizePhone(p.value)?.canonical ?? p.value;
    const prev = map.get(key);
    if (!prev || confRank(p.confidence) > confRank(prev.confidence)) map.set(key, p);
  }
  return Array.from(map.values())
    .sort((a, b) => confRank(b.confidence) - confRank(a.confidence))
    .map(({ value, type, confidence, source, pageUrl }) => ({ value, type, confidence, source, pageUrl }));
}

function pickBestEmail(emails: EmailContact[], seed: NormalizedSeed): string | null {
  if (emails.length === 0) return null;
  const sorted = [...emails].sort((a, b) => {
    const cr = confRank(b.confidence) - confRank(a.confidence);
    if (cr !== 0) return cr;
    const aPerson = a.type === 'person' ? (seed.mode === 'person' ? 1 : 0) : 0;
    const bPerson = b.type === 'person' ? (seed.mode === 'person' ? 1 : 0) : 0;
    return bPerson - aPerson;
  });
  return sorted[0]?.value ?? null;
}

function buildSocials(profiles: ProfileCandidate[], seed: NormalizedSeed): Socials {
  const out: Socials = { linkedin: null, facebook: null, instagram: null, twitter: null, youtube: null, yelp: null, tiktok: null };
  if (!seed.options.includeSocials) return out;
  for (const p of profiles) {
    if (p.platform !== 'other' && !out[p.platform]) out[p.platform] = p.url;
  }
  return out;
}

function profileSource(profiles: ProfileCandidate[], url: string): string {
  return profiles.find((p) => p.url === url)?.source ?? 'social';
}

function computeStatus(
  pool: CandidatePool,
  emails: EmailContact[],
  phones: PhoneContact[],
  socials: Socials,
): EnrichmentResult['status'] {
  const hasIdentity = pool.accepted !== null;
  const hasContacts = emails.length > 0 || phones.length > 0 || Object.values(socials).some(Boolean);
  if (hasIdentity && hasContacts) return 'enriched';
  if (hasIdentity || hasContacts) return 'partial';
  if (pool.errors.length > 0) return 'error';
  return 'empty';
}

function buildOtherUrls(pool: CandidatePool, seed: NormalizedSeed): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (u: string | null | undefined) => {
    if (!u || seen.has(u)) return;
    seen.add(u);
    out.push(u);
  };
  for (const v of pool.verified) {
    if (!v.accepted && v.score >= 45) push(v.url);
  }
  push(seed.signals.sourceUrl);
  return out.slice(0, 5);
}

function unique(items: string[]): string[] {
  return [...new Set(items.filter(Boolean))];
}

function truncateSnippet(s: string): string | undefined {
  const clean = s.replace(/\s+/g, ' ').trim();
  return clean.length > 200 ? `${clean.slice(0, 200)}…` : clean || undefined;
}
