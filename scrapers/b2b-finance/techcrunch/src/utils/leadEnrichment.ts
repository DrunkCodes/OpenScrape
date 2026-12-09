/**
 * Adapter: this actor → the ported lead-enrichment engine.
 * Turns company seeds into enrichment inputs and flattens results for merging
 * into dataset records.
 */
import {
    enrichBatch as engineEnrichBatch,
    type EnrichInput,
    type EnrichmentResult,
    type ProxyOptions as EngineProxyOptions,
    type Depth,
} from '../lead-enrichment/index.js';
import type { FlatEnrichFields } from '../lead-enrichment/applyFlat.js';

export type { FlatEnrichFields };

export interface LeadSeed {
    /** Stable key for batch merge. */
    key: string;
    platform: string;
    company?: {
        name?: string;
        domainHint?: string;
        industry?: string;
    };
    signals?: {
        sourceUrl?: string;
        listingTitle?: string;
        phoneHint?: string;
        websiteHint?: string;
        description?: string;
        keywords?: string[];
    };
}

export interface ProxyOptions {
    host: string;
    port: string | number;
    username?: string;
    password?: string;
    country?: string;
    poolSize?: number;
}

export interface LeadEnrichOptions {
    proxy?: ProxyOptions | null;
    depth?: Depth;
    concurrency?: number;
    log?: (msg: string) => void;
}

function seedToInput(seed: LeadSeed, opts: LeadEnrichOptions): EnrichInput {
    return {
        company: seed.company,
        signals: {
            sourcePlatform: seed.platform,
            sourceUrl: seed.signals?.sourceUrl,
            listingTitle: seed.signals?.listingTitle,
            phoneHint: seed.signals?.phoneHint,
            websiteHint: seed.signals?.websiteHint,
            description: seed.signals?.description,
            keywords: seed.signals?.keywords,
        },
        options: {
            mode: 'company',
            depth: opts.depth ?? 'standard',
            includeSocials: true,
            proxy: opts.proxy
                ? {
                    host: opts.proxy.host,
                    port: opts.proxy.port,
                    username: opts.proxy.username ?? null,
                    password: opts.proxy.password ?? null,
                    country: opts.proxy.country ?? 'us',
                    poolSize: opts.proxy.poolSize ?? 4,
                }
                : null,
        },
    };
}

/**
 * Enrich a batch of company seeds, returning flat fields keyed by seed key.
 * Results include companies where nothing was found (list_only) so callers
 * can still export every company.
 */
export async function enrichBatch(
    seeds: LeadSeed[],
    opts: LeadEnrichOptions = {},
): Promise<Map<string, FlatEnrichFields>> {
    const out = new Map<string, FlatEnrichFields>();
    if (!seeds.length) return out;

    const depth = opts.depth ?? (seeds.length >= 6 ? 'fast' : 'standard');
    const concurrency = Math.max(1, Math.min(opts.concurrency ?? (seeds.length >= 8 ? 6 : seeds.length >= 4 ? 5 : 4), 8));
    opts.log?.(`lead details: ${seeds.length} compan${seeds.length > 1 ? 'ies' : 'y'}, depth ${depth}, ${concurrency} parallel`);

    const inputs = seeds.map((s) => seedToInput(s, { ...opts, depth }));
    const { createLogger } = await import('../lead-enrichment/context.js');
    const quietLog = opts.log ? createLogger(false) : createLogger(true);
    const results = await engineEnrichBatch(inputs, { concurrency, runtime: { log: quietLog } });

    for (let i = 0; i < seeds.length; i++) {
        const seed = seeds[i];
        const r = results[i];
        if (!seed || !r) continue;
        out.set(seed.key, resultToFlat(r));
    }
    return out;
}

function socialsOf(socials: Record<string, string | null> | null | undefined): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(socials ?? {})) {
        if (v) out[k] = v;
    }
    return out;
}

export function resultToFlat(r: EnrichmentResult): FlatEnrichFields {
    const emails = (r.emails || []).map((e) => e.value).filter(Boolean);
    const phones = (r.phones || []).map((p) => p.value).filter(Boolean);
    const socials = socialsOf(r.socials as unknown as Record<string, string | null>);
    return {
        website: r.website || undefined,
        websiteDomain: r.websiteDomain || undefined,
        websiteConfidence: r.websiteConfidence || undefined,
        email: r.email || emails[0],
        emails: emails.length ? emails : undefined,
        phone: r.phone || phones[0],
        phones: phones.length ? phones : undefined,
        socials: Object.keys(socials).length ? socials : undefined,
        linkedinUrl: socials.linkedin || r.socials?.linkedin || undefined,
        facebookUrl: socials.facebook || r.socials?.facebook || undefined,
        instagramUrl: socials.instagram || r.socials?.instagram || undefined,
        twitterUrl: socials.twitter || r.socials?.twitter || undefined,
        enrichmentLevel:
            r.status === 'enriched'
                ? 'website'
                : r.status === 'partial'
                    ? 'partial'
                    : 'list_only',
        enriched: r.status === 'enriched' || r.status === 'partial',
        confidence: r.confidence?.overall,
    };
}

export function mergeFlatIntoRecord<T extends Record<string, unknown>>(
    record: T,
    flat: FlatEnrichFields,
): T & { hasLeadDetails?: boolean } {
    const next = { ...record } as T & FlatEnrichFields & { hasLeadDetails?: boolean };
    if (flat.website) next.website = flat.website;
    if (flat.websiteDomain) next.websiteDomain = flat.websiteDomain;
    if (flat.websiteConfidence) next.websiteConfidence = flat.websiteConfidence;
    if (flat.email) next.email = flat.email;
    if (flat.emails?.length) next.emails = flat.emails;
    if (flat.phone) next.phone = flat.phone;
    if (flat.phones?.length) next.phones = flat.phones;
    if (flat.socials) next.socials = flat.socials;
    if (flat.linkedinUrl) next.linkedinUrl = flat.linkedinUrl;
    if (flat.twitterUrl) next.twitterUrl = flat.twitterUrl;
    if (flat.enrichmentLevel) next.enrichmentLevel = flat.enrichmentLevel;
    if (flat.enriched != null) next.enriched = flat.enriched;
    if (flat.confidence) next.confidence = flat.confidence;
    next.hasLeadDetails = flat.enriched === true;
    return next;
}

export type { EngineProxyOptions };
