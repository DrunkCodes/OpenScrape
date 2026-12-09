import { resolveLocale } from './locales.js';
import type { ActorInput, EventsSortBy } from '../types.js';

const SORT_PARAM: Record<EventsSortBy, string | undefined> = {
    date: 'date',
    popular: 'popular',
    distance: 'distance',
};

/** Derive a Yelp events city slug from a location string ("Paris, FR" → "paris"). */
export function eventsCitySlug(location: string): string {
    return location
        .split(',')[0]!
        .trim()
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
}

/**
 * Build a Yelp events listing URL.
 *
 * The `/events?find_loc=X` page is a mostly-navigational landing page; the actual
 * event cards live at `/events/{city}/browse`. We therefore target the browse
 * page derived from the location. Note events are served for the access (gateway)
 * country, so the city should be a gateway-country city for results.
 */
export function buildEventsListUrl(input: ActorInput, location?: string): string {
    const locale = resolveLocale(input.locale);
    const loc = (location ?? input.eventsLocation ?? '').trim();
    const slug = loc ? eventsCitySlug(loc) : '';

    const params = new URLSearchParams();

    const sort = input.eventsSortBy ?? 'date';
    const sortValue = SORT_PARAM[sort];
    if (sortValue && sortValue !== 'date') {
        params.set('sortby', sortValue);
    }

    if (input.eventsFreeOnly) {
        params.set('attrs', 'free');
    }

    if (input.eventsDateFrom?.trim()) {
        params.set('date_from', input.eventsDateFrom.trim());
    }

    if (input.eventsDateTo?.trim()) {
        params.set('date_to', input.eventsDateTo.trim());
    }

    const qs = params.toString();

    if (slug) {
        const base = `${locale.baseUrl}/events/${slug}/browse`;
        return qs ? `${base}?${qs}` : base;
    }

    // No location: fall back to the generic events landing page.
    return qs ? `${locale.baseUrl}/events?${qs}` : `${locale.baseUrl}/events`;
}
