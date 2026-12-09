import { load } from 'cheerio';
import { resolveLocale } from '../config/locales.js';
import type { AddressObject, Coordinates, EventsRecord } from '../types.js';
import { decodeHtmlEntities, nowIso, truncateText } from '../utils/parsing.js';

const HYPERNOVA_SCRIPT_RE =
    /<script[^>]*data-hypernova-key="[^"]*"[^>]*type="application\/json"[^>]*>([\s\S]*?)<\/script>/gi;

export interface ParsedEventItem {
    eventId: string | null;
    title: string;
    url: string;
    date: string | null;
    endDate: string | null;
    venue: { name: string | null; url: string | null };
    venueUrl: string | null;
    address: AddressObject | null;
    coordinates: Coordinates | null;
    price: string | null;
    isFree: boolean | null;
    category: string | null;
    organizer: string | null;
    attendeeCount: number | null;
    description: string | null;
    imageUrl: string | null;
}

function safeJsonParse(text: string): unknown | null {
    try {
        return JSON.parse(text);
    } catch {
        return null;
    }
}

function cleanEmbeddedJson(raw: string): string {
    return raw.replace(/^<!--/, '').replace(/-->$/, '').trim();
}

function extractHypernovaPayloads(html: string): unknown[] {
    const payloads: unknown[] = [];
    for (const match of html.matchAll(HYPERNOVA_SCRIPT_RE)) {
        const parsed = safeJsonParse(cleanEmbeddedJson(match[1] ?? ''));
        if (parsed) payloads.push(parsed);
    }
    return payloads;
}

function parseAddress(value: unknown): AddressObject | null {
    if (typeof value === 'string' && value.trim()) {
        return { street: null, city: null, state: null, zip: null, country: null, formatted: value.trim() };
    }

    if (!value || typeof value !== 'object') return null;

    const record = value as Record<string, unknown>;
    const street =
        (typeof record.street === 'string' && record.street) ||
        (typeof record.address1 === 'string' && record.address1) ||
        null;
    const city = typeof record.city === 'string' ? record.city : null;
    const state = typeof record.state === 'string' ? record.state : null;
    const zip =
        (typeof record.zip === 'string' && record.zip) ||
        (typeof record.zipCode === 'string' && record.zipCode) ||
        (typeof record.zip_code === 'string' && record.zip_code) ||
        null;
    const country = typeof record.country === 'string' ? record.country : null;

    const displayAddress = Array.isArray(record.displayAddress)
        ? record.displayAddress.filter((line): line is string => typeof line === 'string')
        : Array.isArray(record.display_address)
          ? record.display_address.filter((line): line is string => typeof line === 'string')
          : [];

    const formatted =
        (typeof record.formattedAddress === 'string' && record.formattedAddress) ||
        (typeof record.formatted === 'string' && record.formatted) ||
        (displayAddress.length ? displayAddress.join(', ') : null);

    if (!street && !city && !formatted) return null;

    return { street, city, state, zip, country, formatted };
}

function parseCoordinates(value: unknown): Coordinates | null {
    if (!value || typeof value !== 'object') return null;

    const record = value as Record<string, unknown>;
    const latitude =
        typeof record.latitude === 'number'
            ? record.latitude
            : typeof record.lat === 'number'
              ? record.lat
              : null;
    const longitude =
        typeof record.longitude === 'number'
            ? record.longitude
            : typeof record.lng === 'number'
              ? record.lng
              : typeof record.long === 'number'
                ? record.long
                : null;

    if (latitude === null || longitude === null) return null;
    return { latitude, longitude };
}

function parseAttendeeCount(record: Record<string, unknown>): number | null {
    const candidates = [
        record.attendeeCount,
        record.attendingCount,
        record.attending_count,
        record.interestedCount,
        record.interested_count,
    ];

    for (const value of candidates) {
        if (typeof value === 'number' && Number.isFinite(value)) return value;
    }

    return null;
}

function walkForEvents(node: unknown, baseUrl: string, out: ParsedEventItem[], seen: Set<string>): void {
    if (!node) return;

    if (Array.isArray(node)) {
        for (const item of node) walkForEvents(item, baseUrl, out, seen);
        return;
    }

    if (typeof node !== 'object') return;

    const record = node as Record<string, unknown>;
    const title =
        (typeof record.title === 'string' && record.title) ||
        (typeof record.name === 'string' && record.name) ||
        null;
    const eventUrl =
        (typeof record.url === 'string' && record.url) ||
        (typeof record.eventUrl === 'string' && record.eventUrl) ||
        (typeof record.canonicalUrl === 'string' && record.canonicalUrl) ||
        null;

    const eventId =
        (typeof record.eventId === 'string' && record.eventId) ||
        (typeof record.id === 'string' && record.id) ||
        null;

    if (title && eventUrl && /\/events\//i.test(eventUrl)) {
        const absoluteUrl = eventUrl.startsWith('http') ? eventUrl : `${baseUrl}${eventUrl}`;
        const key = eventId ?? absoluteUrl;
        if (!seen.has(key)) {
            seen.add(key);

            const venueRaw = record.venue;
            const venue =
                venueRaw && typeof venueRaw === 'object'
                    ? {
                          name:
                              typeof (venueRaw as Record<string, unknown>).name === 'string'
                                  ? ((venueRaw as Record<string, unknown>).name as string)
                                  : null,
                          url:
                              typeof (venueRaw as Record<string, unknown>).url === 'string'
                                  ? ((venueRaw as Record<string, unknown>).url as string)
                                  : null,
                      }
                    : { name: null, url: null };

            const locationRaw = record.location ?? record.address;
            const address = parseAddress(locationRaw);
            const coordinates = parseCoordinates(locationRaw) ?? parseCoordinates(record);

            const price =
                (typeof record.price === 'string' && record.price) ||
                (typeof record.cost === 'string' && record.cost) ||
                null;

            out.push({
                eventId,
                title: decodeHtmlEntities(title.trim()),
                url: absoluteUrl,
                date:
                    (typeof record.startDate === 'string' && record.startDate) ||
                    (typeof record.time_start === 'string' && record.time_start) ||
                    (typeof record.date === 'string' && record.date) ||
                    null,
                endDate:
                    (typeof record.endDate === 'string' && record.endDate) ||
                    (typeof record.time_end === 'string' && record.time_end) ||
                    null,
                venue,
                venueUrl: venue.url,
                address,
                coordinates,
                price,
                isFree:
                    record.isFree === true ||
                    record.is_free === true ||
                    (typeof price === 'string' ? /free/i.test(price) : null),
                category:
                    (typeof record.category === 'string' && record.category) ||
                    (typeof record.eventCategory === 'string' && record.eventCategory) ||
                    null,
                organizer:
                    (typeof record.organizer === 'string' && record.organizer) ||
                    (typeof record.organizerName === 'string' && record.organizerName) ||
                    null,
                attendeeCount: parseAttendeeCount(record),
                description:
                    typeof record.description === 'string'
                        ? truncateText(decodeHtmlEntities(record.description), 2000)
                        : null,
                imageUrl:
                    (typeof record.imageUrl === 'string' && record.imageUrl) ||
                    (typeof record.photoUrl === 'string' && record.photoUrl) ||
                    (typeof record.image_url === 'string' && record.image_url) ||
                    null,
            });
        }
    }

    for (const value of Object.values(record)) {
        if (value && typeof value === 'object') {
            walkForEvents(value, baseUrl, out, seen);
        }
    }
}

/** Navigation / non-event slugs that appear under /events/. */
const EVENTS_NAV_SLUGS = new Set(['create', 'browse', 'feed', 'search', 'on-the-list']);

/**
 * A real Yelp event URL is `/events/{slug}` where the slug is a long descriptive,
 * hyphenated name (e.g. `paris-voyage-extraordinaire-...`). City landing pages
 * (`/events/paris`) and section pages (`/events/paris/browse`) are navigation.
 */
function isRealEventPath(pathname: string): boolean {
    const parts = pathname.split('/').filter(Boolean);
    if (parts.length !== 2 || parts[0] !== 'events') return false;
    const slug = decodeURIComponent(parts[1]).toLowerCase();
    if (EVENTS_NAV_SLUGS.has(slug)) return false;
    // Real events have multi-word, hyphenated slugs; city names are single tokens.
    return (slug.match(/-/g)?.length ?? 0) >= 2;
}

function toPathname(href: string): string | null {
    try {
        return new URL(href, 'https://www.yelp.fr').pathname;
    } catch {
        return null;
    }
}

/** Parse the date/venue line out of an event card's aggregated text. */
function parseCardMeta(cardText: string, title: string): { date: string | null; venue: string | null } {
    // Card text starts with the title, then "<date range> <venue> — <city> <description>".
    let rest = cardText.startsWith(title) ? cardText.slice(title.length).trim() : cardText;
    // Date range up to the venue separator "—"; venue is the segment before "—".
    const dashIdx = rest.indexOf('—');
    let venue: string | null = null;
    let datePart = rest;
    if (dashIdx !== -1) {
        const beforeDash = rest.slice(0, dashIdx).trim();
        // The venue name is the tail of the pre-dash text after the date/time tokens.
        const timeEnd = beforeDash.match(/\d{1,2}:\d{2}/g);
        if (timeEnd) {
            const lastTime = beforeDash.lastIndexOf(timeEnd[timeEnd.length - 1]!);
            const afterTime = beforeDash.slice(lastTime).replace(/^\d{1,2}:\d{2}/, '').trim();
            venue = afterTime || null;
            datePart = beforeDash.slice(0, lastTime + (timeEnd[timeEnd.length - 1]!.length)).trim();
        } else {
            venue = beforeDash || null;
        }
    }
    const date = datePart ? datePart.replace(/\s+/g, ' ').trim().slice(0, 120) || null : null;
    return { date, venue };
}

/** Extract real event cards from the rendered events browse DOM. */
function parseEventCardsFromDom(
    $: ReturnType<typeof load>,
    baseUrl: string,
    events: ParsedEventItem[],
    seen: Set<string>,
): void {
    $('a[href*="/events/"]').each((_idx, element) => {
        const href = $(element).attr('href');
        if (!href) return;
        const pathname = toPathname(href);
        if (!pathname || !isRealEventPath(pathname)) return;

        const absoluteUrl = href.startsWith('http') ? href : `${baseUrl}${href}`;
        const key = pathname;
        if (seen.has(key)) return;

        // Climb to the card container (holds an image + descriptive text).
        let card = $(element);
        for (let up = 0; up < 7; up += 1) {
            const parent = card.parent();
            if (!parent.length) break;
            card = parent;
            if (card.is('.card') || (card.find('img').length && card.text().replace(/\s+/g, ' ').trim().length > 30)) {
                break;
            }
        }

        const img = card.find('img').first();
        const title = decodeHtmlEntities(
            (img.attr('alt') || card.find('a[href*="/events/"]').filter((_i, a) => {
                const p = toPathname($(a).attr('href') ?? '');
                return Boolean(p && isRealEventPath(p));
            }).text() || $(element).text()).replace(/\s+/g, ' ').trim(),
        );
        if (!title || title.length < 3) return;

        seen.add(key);

        const cardText = card.text().replace(/\s+/g, ' ').trim();
        const { date, venue } = parseCardMeta(cardText, title);

        // Category link within the card: /events/{city}/browse?c=N
        const categoryLink = card
            .find('a[href*="/browse?c="]')
            .first();
        const category = categoryLink.length
            ? decodeHtmlEntities(categoryLink.text().replace(/\s+/g, ' ').trim()) || null
            : null;

        const isFree = /\b(gratuit|free)\b/i.test(cardText) ? true : null;

        events.push({
            eventId: pathname.split('/').filter(Boolean)[1] ?? null,
            title,
            url: absoluteUrl,
            date,
            endDate: null,
            venue: { name: venue, url: null },
            venueUrl: null,
            address: venue ? { street: null, city: null, state: null, zip: null, country: null, formatted: venue } : null,
            coordinates: null,
            price: null,
            isFree,
            category,
            organizer: null,
            attendeeCount: null,
            description: null,
            imageUrl: img.attr('src') ?? null,
        });
    });
}

/** Parse Yelp events listing HTML / embedded JSON into event items. */
export function parseEventsFromHtml(html: string, _sourceUrl: string): ParsedEventItem[] {
    const locale = resolveLocale();
    const baseUrl = locale.baseUrl;
    const events: ParsedEventItem[] = [];
    const seen = new Set<string>();

    for (const payload of extractHypernovaPayloads(html)) {
        walkForEvents(payload, baseUrl, events, seen);
    }

    const ldRegex = /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
    for (const match of html.matchAll(ldRegex)) {
        const parsed = safeJsonParse(match[1]?.trim() ?? '');
        if (parsed) walkForEvents(parsed, baseUrl, events, seen);
    }

    const $ = load(html);
    parseEventCardsFromDom($, baseUrl, events, seen);

    return events;
}

export function toEventsRecord(item: ParsedEventItem, locale: string): EventsRecord {
    return {
        featureType: 'events',
        locale,
        scrapedAt: nowIso(),
        url: item.url,
        eventId: item.eventId,
        title: item.title,
        date: item.date,
        endDate: item.endDate,
        venue: item.venue,
        venueUrl: item.venueUrl,
        address: item.address,
        coordinates: item.coordinates,
        price: item.price,
        isFree: item.isFree,
        category: item.category,
        organizer: item.organizer,
        attendeeCount: item.attendeeCount,
        description: item.description,
        imageUrl: item.imageUrl,
    };
}
