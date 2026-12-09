import type { LinkedInKind } from '../extract.js';
import { normalizeLinkedInUrl } from '../extract.js';

export interface WikidataHit {
    name: string;
    description: string | null;
    profileUrl: string | null;
    companyUrl: string | null;
}

export interface WikidataContext {
    guestRequest: (url: string, options?: { searchParams?: Record<string, string | number | undefined> }) => Promise<string>;
    log?: (message: string) => void;
}

/** Search Wikidata for notable people/companies, then resolve LinkedIn URLs from claims. */
export async function discoverViaWikidata(
    ctx: WikidataContext,
    query: string,
    kind: LinkedInKind,
    limit: number,
): Promise<string[]> {
    if (kind === 'posts') return [];
    const hits = await searchWikidataEntities(ctx, query, kind, Math.min(limit * 2, 20));
    const urls: string[] = [];
    for (const hit of hits) {
        const url = kind === 'in' ? hit.profileUrl : hit.companyUrl;
        if (url) {
            const n = normalizeLinkedInUrl(url, kind);
            if (n) urls.push(n);
        }
    }
    ctx.log?.(`Search lookup: ${urls.length} ${kind} result(s)`);
    return urls.slice(0, limit);
}

async function searchWikidataEntities(
    ctx: WikidataContext,
    query: string,
    kind: LinkedInKind,
    limit: number,
): Promise<WikidataHit[]> {
    const raw = await ctx.guestRequest('https://www.wikidata.org/w/api.php', {
        searchParams: {
            action: 'wbsearchentities',
            search: query,
            language: 'en',
            format: 'json',
            type: 'item',
            limit,
        },
    });
    const data = JSON.parse(raw) as {
        search?: { id?: string; label?: string; description?: string }[];
    };
    const out: WikidataHit[] = [];
    for (const hit of data.search ?? []) {
        if (!hit.id || !hit.label) continue;
        const linkedin = await fetchEntityLinkedIn(ctx, hit.id, kind);
        out.push({
            name: hit.label,
            description: hit.description ?? null,
            profileUrl: kind === 'in' ? linkedin : null,
            companyUrl: kind === 'company' ? linkedin : null,
        });
    }
    return out;
}

async function fetchEntityLinkedIn(
    ctx: WikidataContext,
    entityId: string,
    kind: LinkedInKind,
): Promise<string | null> {
    const raw = await ctx.guestRequest('https://www.wikidata.org/w/api.php', {
        searchParams: {
            action: 'wbgetentities',
            ids: entityId,
            format: 'json',
            props: 'claims',
        },
    });
    const data = JSON.parse(raw) as {
        entities?: Record<string, { claims?: Record<string, { mainsnak?: { datavalue?: { value?: unknown } } }[]> }>;
    };
    const claims = data.entities?.[entityId]?.claims ?? {};

    // P6634 = LinkedIn organization ID (numeric or slug)
    const orgId = stringClaim(claims['P6634']);
    if (kind === 'company' && orgId) {
        if (/^\d+$/.test(orgId)) {
            return `https://www.linkedin.com/company/${orgId}`;
        }
        return `https://www.linkedin.com/company/${orgId}`;
    }

    // P4264 — LinkedIn personal profile (when present)
    const personal = stringClaim(claims['P4264']);
    if (kind === 'in' && personal) {
        if (personal.startsWith('http')) return personal;
        return `https://www.linkedin.com/in/${personal}`;
    }

    // P856 official website — sometimes points to linkedin
    const website = stringClaim(claims['P856']);
    if (website && /linkedin\.com/i.test(website)) return website;

    return null;
}

function stringClaim(claim: { mainsnak?: { datavalue?: { value?: unknown } } }[] | undefined): string | null {
    const v = claim?.[0]?.mainsnak?.datavalue?.value;
    if (typeof v === 'string') return v;
    if (v && typeof v === 'object' && 'id' in v) return String((v as { id: string }).id);
    return null;
}

/** Harvest person names from Wikidata to feed name-targeted search-engine queries. */
export async function harvestWikidataNames(ctx: WikidataContext, query: string, limit: number): Promise<string[]> {
    const raw = await ctx.guestRequest('https://www.wikidata.org/w/api.php', {
        searchParams: {
            action: 'wbsearchentities',
            search: query,
            language: 'en',
            format: 'json',
            type: 'item',
            limit,
        },
    });
    const data = JSON.parse(raw) as { search?: { label?: string; description?: string }[] };
    return (data.search ?? [])
        .map((s) => s.label?.trim())
        .filter((n): n is string => Boolean(n));
}
