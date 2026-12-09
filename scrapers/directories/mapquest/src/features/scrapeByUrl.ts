/**
 * Scrape by URL: turn a MapQuest business link into the same canonical record
 * shape that keyword search produces — one page read per link.
 *
 * Accepts the links this Actor emits (`mapquestUrl`) and any MapQuest business
 * page link of the form `https://www.mapquest.com/.../<slug>-<placeId>`.
 */

import { parsePlacePage } from '../parsers/entity.js';
import type { LinkMatch } from '../types.js';
import type { MapquestClient, RawMqNode } from '../utils/mapquestClient.js';

export interface ParsedMapquestUrl {
    /** The URL exactly as the user supplied it. */
    url: string;
    /** Business name derived from the link slug. */
    title: string;
    /** Business identifier carried by the link, when present. */
    mqId: string | null;
}

export interface ResolvedPlace {
    sourceUrl: string;
    title: string;
    mqId: string | null;
    /** The business facts resolved for this link, when found. */
    node: RawMqNode | null;
    /** How confidently the link was matched to this business. */
    linkMatch: LinkMatch;
}

function slugToTitle(slug: string): string {
    return slug
        .replace(/-\d+$/, '')
        .split('-')
        .filter(Boolean)
        .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
        .join(' ');
}

/**
 * Parse a MapQuest business link. Returns null when the link is not a
 * MapQuest URL or does not identify a business page.
 */
export function parseMapquestUrl(raw: string): ParsedMapquestUrl | null {
    const value = (raw ?? '').trim();
    if (!value) return null;

    let url: URL;
    try {
        url = new URL(value);
    } catch {
        return null;
    }

    if (!/(^|\.)mapquest\.com$/i.test(url.hostname)) return null;

    const segments = url.pathname.split('/').filter(Boolean);
    if (!segments.length) return null;
    const last = segments[segments.length - 1];
    if (/^(search|directions|travel|maps)$/i.test(last)) return null;

    const idMatch = /-(\d+)\/?$/.exec(`/${last}`);
    const mqId = idMatch ? idMatch[1] : null;
    const title = slugToTitle(last);
    if (!title && !mqId) return null;

    return { url: value, title: title || 'MapQuest business', mqId };
}

/**
 * Resolve a MapQuest business link to its business facts. The page read
 * returns the same structured facts used for detail enrichment.
 */
export async function resolvePlaceByUrl(rawUrl: string, client: MapquestClient): Promise<ResolvedPlace | null> {
    const parsed = parseMapquestUrl(rawUrl);
    if (!parsed) return null;

    const html = await client.fetchPlacePage(parsed.url).catch(() => null);
    if (!html) return null;
    const facts = parsePlacePage(html);

    const node: RawMqNode | null = facts
        ? {
              id: parsed.mqId ?? parsed.url,
              name: facts.name ?? parsed.title,
              url: parsed.url,
              phone: facts.phone,
              rating: facts.rating !== null ? { provider: null, value: facts.rating } : null,
              reviews: facts.reviewCount !== null ? { totalCount: facts.reviewCount } : null,
              location: {
                  street: facts.addressLine,
                  region: facts.state,
                  postcode: facts.postalCode,
                  locality: facts.city,
              },
          }
        : null;

    if (!node) return null;

    return {
        sourceUrl: parsed.url,
        title: node.name,
        mqId: parsed.mqId,
        node,
        linkMatch: parsed.mqId ? 'business_id' : 'business_name',
    };
}
