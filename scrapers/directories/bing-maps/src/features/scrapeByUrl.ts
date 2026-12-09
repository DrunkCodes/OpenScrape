/**
 * Scrape by URL: turn a Bing Maps business link into the same canonical record
 * shape that keyword search produces — one request per link.
 *
 * Accepts the links this Actor emits (`bingUrl`), links copied from a Bing Maps
 * business card, and any Bing Maps link carrying a business name (`q`) and/or a
 * business identity (`filters=ypid:…`) plus optional map position (`cp`/`lvl`).
 */

import { BingClient, type MapCenter } from '../utils/bingClient.js';
import { parseInfobox, type RawBingEntity, type RawBingFacts } from '../parsers/entity.js';
import type { LinkMatch } from '../types.js';

export interface ParsedBingUrl {
    /** The URL exactly as the user supplied it. */
    url: string;
    /** Business name carried by the link. */
    title: string;
    /** Business identifier carried by the link, when present. */
    ypid: string | null;
    /** Map position carried by the link (`cp`/`lvl`), when present. */
    center: MapCenter | null;
}

export interface ResolvedPlace {
    sourceUrl: string;
    title: string;
    ypid: string | null;
    /** The listing resolved for this link, when one was found. */
    entity: RawBingEntity | null;
    /** Structured address + opening hours for the resolved business. */
    facts: RawBingFacts | null;
    /** How confidently the link was matched to this business. */
    linkMatch: LinkMatch;
}

function cleanText(value: string): string {
    return value.replace(/\s+/g, ' ').trim();
}

function parseCenter(url: URL): MapCenter | null {
    const cp = url.searchParams.get('cp');
    if (!cp) return null;

    const [latRaw, lonRaw] = cp.split('~');
    const latitude = Number.parseFloat(latRaw ?? '');
    const longitude = Number.parseFloat(lonRaw ?? '');
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;

    const lvl = Number.parseFloat(url.searchParams.get('lvl') ?? '');
    return {
        latitude,
        longitude,
        zoom: Number.isFinite(lvl) ? Math.min(Math.max(lvl, 3), 19) : 13,
    };
}

/** Normalize a business name for comparison. */
function normalizeName(value: string): string {
    return value
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
}

function namesMatch(candidate: string, target: string): boolean {
    const a = normalizeName(candidate);
    const b = normalizeName(target);
    if (!a || !b) return false;
    return a === b || a.includes(b) || b.includes(a);
}

/**
 * Parse a Bing Maps business link. Returns null when the link is not a Bing Maps
 * URL or does not identify a business by name.
 */
export function parseBingMapsUrl(raw: string): ParsedBingUrl | null {
    const value = (raw ?? '').trim();
    if (!value) return null;

    let url: URL;
    try {
        url = new URL(value);
    } catch {
        return null;
    }

    if (!/(^|\.)bing\.com$/i.test(url.hostname)) return null;

    const title = cleanText(url.searchParams.get('q') ?? url.searchParams.get('name') ?? '');
    if (!title) return null;

    const ID_PATTERN = /ypid\s*:\s*"?([\w.-]+)"?/i;
    const idMatch = ID_PATTERN.exec(url.searchParams.get('filters') ?? '') ?? ID_PATTERN.exec(url.search);
    const ypid = idMatch ? idMatch[1] : null;

    return { url: value, title, ypid, center: parseCenter(url) };
}

function ypidOf(entity: RawBingEntity | null): string | null {
    const id = entity?.entity?.id ?? '';
    if (!id) return null;
    return id.startsWith('ypid:') ? id.slice(5) : id;
}

/**
 * Resolve a Bing Maps business link to its listing.
 *
 * When the link pins a business identity, the resolved business must agree
 * (matching id, or at least a matching name) — a mismatched link fails loudly
 * rather than exporting the wrong business.
 */
export async function resolvePlaceByUrl(rawUrl: string, client: BingClient): Promise<ResolvedPlace | null> {
    const parsed = parseBingMapsUrl(rawUrl);
    if (!parsed) return null;

    const html = await client.fetchInfobox({ query: parsed.title, center: parsed.center });
    const card = parseInfobox(html, parsed.ypid ? `ypid:${parsed.ypid}` : null);

    const listing = card.entity?.entity;
    const title = cleanText(listing?.title ?? parsed.title);

    const idsAgree =
        Boolean(parsed.ypid) && Boolean(listing?.id) && (listing?.id === parsed.ypid || listing?.id === `ypid:${parsed.ypid}`);

    // A link that pins a business must not resolve to an unrelated one.
    if (parsed.ypid && listing?.id && !idsAgree && !namesMatch(listing.title ?? '', parsed.title)) {
        return null;
    }

    // Nothing usable came back (no listing and no address) — fail loudly instead of
    // exporting a row built from the link text alone.
    const addressFields = card.facts?.addressFields;
    const hasAddress = Boolean(addressFields?.addressLine || addressFields?.formattedAddress);
    if (!card.entity && !hasAddress) return null;

    return {
        sourceUrl: parsed.url,
        title,
        ypid: idsAgree ? parsed.ypid : ypidOf(card.entity),
        entity: card.entity,
        facts: card.facts,
        linkMatch: idsAgree ? 'business_id' : 'business_name',
    };
}
