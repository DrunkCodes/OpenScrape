/**
 * Structured extraction for the directory.
 *
 * Three shapes come out of here: fast company rows from a listing page, full
 * company details from a profile page, and the published client reviews. All of
 * them merge onto ONE row — nothing is filtered or dropped.
 */

import * as cheerio from 'cheerio';
import type { CompanyRecord, OfficeRecord, RatingBreakdown, ReviewRecord } from '../types.js';
import { absoluteUrl, cleanProfileUrl, extractProfileId } from './urls.js';

/** A cheerio selection. The element type is intentionally loose here. */
type Sel = cheerio.Cheerio<any>;

/**
 * A company page path on this directory: `/profile/<slug>` with nothing else.
 * Paid placements link out through a tracking redirect, which is not a company
 * path and must never be mistaken for one.
 */
const PROFILE_PATH = /^\/profile\/([a-z0-9-]+)\/?(?:[?#].*)?$/i;
const PROFILE_LINK = /^https?:\/\/(?:www\.)?clutch\.co\/profile\/([a-z0-9-]+)\/?$/i;

// ── Small value parsers ────────────────────────────────────────────────────

function text(el: Sel | undefined): string | undefined {
    const value = el?.text().replace(/\s+/g, ' ').trim();
    return value || undefined;
}

function attr(el: Sel | undefined, name: string): string | undefined {
    const value = el?.attr(name)?.trim();
    return value || undefined;
}

/** `"1,000 - 9,999"` → `{ min: 1000, max: 9999 }`. */
export function parseBand(raw: string | undefined): { min?: number; max?: number } {
    if (!raw) return {};
    const numbers = [...raw.matchAll(/[\d][\d,]*/g)]
        .map((m) => Number.parseInt(m[0].replace(/,/g, ''), 10))
        .filter((n) => Number.isFinite(n));
    if (!numbers.length) return {};
    const min = numbers[0]!;
    const max = numbers.length > 1 ? numbers[1]! : min;
    return max >= min ? { min, max } : { min, max: min };
}

/** `"$25,000+"` → `25000`. */
export function parseMoney(raw: string | undefined): number | undefined {
    if (!raw) return undefined;
    const match = /\$\s*([\d][\d,]*)/.exec(raw);
    if (!match) return undefined;
    const value = Number.parseInt(match[1]!.replace(/,/g, ''), 10);
    return Number.isFinite(value) ? value : undefined;
}

/** `"4.8"` → `4.8`. Rejects anything outside the 0–5 rating scale. */
function parseRating(raw: string | undefined): number | undefined {
    if (!raw) return undefined;
    const value = Number.parseFloat(raw);
    return Number.isFinite(value) && value >= 0 && value <= 5 ? value : undefined;
}

function parseCount(raw: string | undefined | number): number | undefined {
    if (raw === undefined || raw === null) return undefined;
    if (typeof raw === 'number') return Number.isFinite(raw) ? raw : undefined;
    const match = /([\d][\d,]*)/.exec(raw);
    if (!match) return undefined;
    const value = Number.parseInt(match[1]!.replace(/,/g, ''), 10);
    return Number.isFinite(value) ? value : undefined;
}

function dedupe(values: (string | undefined)[], limit = 40): string[] {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const value of values) {
        const clean = (value || '').trim();
        if (!clean) continue;
        const key = clean.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(clean);
        if (out.length >= limit) break;
    }
    return out;
}

/** Strip the trailing "+5 services" overflow marker from a focus-area entry. */
function cleanServiceLabel(raw: string): string {
    return raw
        .replace(/^\s*\d+%\s*/, '')
        .replace(/\s*\+\d+\s+services?\s*$/i, '')
        .replace(/\s+/g, ' ')
        .trim();
}

// ── Listing pages ──────────────────────────────────────────────────────────

export interface SearchMeta {
    service: string;
    location: string;
    taskIndex: number;
    taskLabel: string;
}

/**
 * Read the company rows off a listing page.
 *
 * Scoped to the results list itself — the page also renders a separate
 * "related companies" block with its own numbering, and reading that would
 * quietly pad every page with companies the user did not ask for.
 */
export function parseDirectoryPage(html: string, meta: SearchMeta): CompanyRecord[] {
    const $ = cheerio.load(html);
    const list = $('#providers__list').first();
    const rows: CompanyRecord[] = [];

    // Walk every company card in the results list rather than the list items:
    // paid placements are marked up in a way that nests several cards inside one
    // list item, so iterating list items silently skips companies.
    list.find('.provider-row').each((_, el) => {
        const row: Sel = $(el);
        if (!row.length) return;

        const titleLink: Sel = row.find('a.provider__title-link').first();
        const profileUrl = resolveProfileUrl($, row, titleLink);
        const name = attr(row, 'data-title') || text(titleLink);
        if (!profileUrl || !name) return;

        const minProjectSize = text(row.find('.min-project-size'));
        const hourlyRate = text(row.find('.hourly-rate'));
        const employees = text(row.find('.employees-count'));
        const employeesBand = parseBand(employees);
        const hourlyBand = parseBand((hourlyRate || '').replace(/\$\s*/g, '').replace(/\/hr/i, ''));
        const verificationLevel = text(row.find('.provider__verified-mark'));
        const services = dedupe(
            row
                .find('.provider__services-list-item')
                .map((__, el) => cleanServiceLabel($(el).text()))
                .get(),
        );

        const record: CompanyRecord = {
            type: 'company',
            platform: 'clutch',
            featureType: 'company_search',
            name,
            profileUrl,
            profileId: attr(row, 'data-clutch-pid') || extractProfileId(profileUrl),
            phone: attr(row.find('meta[itemprop="telephone"]'), 'content'),
            location: text(row.find('[itemprop="address"]')) || text(row.find('.location')),
            rating: parseRating(text(row.find('.sg-rating__number').first())),
            reviewCount:
                parseCount(attr(row.find('meta[itemprop="reviewCount"]'), 'content')) ||
                parseCount(text(row.find('.sg-rating__reviews'))),
            hourlyRate,
            hourlyRateMin: hourlyBand.min,
            hourlyRateMax: hourlyBand.max,
            minProjectSize,
            minProjectSizeValue: parseMoney(minProjectSize),
            employees,
            employeesMin: employeesBand.min,
            employeesMax: employeesBand.max,
            verificationLevel,
            verified: Boolean(verificationLevel),
            sponsored: (row.attr('class') || '').includes('sponsor'),
            logoUrl: attr(row.find('img[property="image"]'), 'src'),
            description: summaryFromCard(row),
            detailsFetched: false,
            reviewsFetched: false,
            leadDetails: false,
            source: 'search',
            searchService: meta.service,
            searchLocation: meta.location || undefined,
            searchTaskIndex: meta.taskIndex,
            searchTaskLabel: meta.taskLabel,
            scrapedAt: new Date().toISOString(),
        };
        if (services.length) record.services = services;

        rows.push(record);
    });

    return rows;
}

/**
 * The company page link for one card.
 *
 * The headline link is the canonical one when it points straight at a company,
 * but a paid placement routes it through a tracking redirect. Those cards still
 * carry the company's own link elsewhere on the card, so the first genuine
 * company path wins.
 */
function resolveProfileUrl($: cheerio.CheerioAPI, row: Sel, titleLink: Sel): string | undefined {
    const titleHref = attr(titleLink, 'href');
    if (titleHref && PROFILE_LINK.test(absoluteUrl(titleHref))) return cleanProfileUrl(absoluteUrl(titleHref));

    for (const element of row.find('a[href]').toArray()) {
        const href = $(element).attr('href') || '';
        const slug = slugFromCardHref(href);
        if (slug) return cleanProfileUrl(`https://clutch.co/profile/${slug}`);
    }
    return undefined;
}

/** Company slug for a card link, or undefined when the link is not one. */
function slugFromCardHref(href: string): string | undefined {
    const direct = PROFILE_PATH.exec(href);
    if (direct) return direct[1];
    try {
        return PROFILE_PATH.exec(new URL(href, 'https://clutch.co/').pathname)?.[1];
    } catch {
        return undefined;
    }
}

/**
 * The short company summary shown on a listing card, trimmed before the
 * interactive review widgets that follow it in the same block.
 */
function summaryFromCard(row: Sel): string | undefined {
    const block: Sel = row.find('.provider__description').first();
    if (!block.length) return undefined;
    const raw = block.text().replace(/\s+/g, ' ').trim();
    if (!raw) return undefined;
    const cut = raw.split(/\s*(?:Was this helpful\?|Read \d+ (?:Recent )?Reviews|Show More|Show Less)\s*/i)[0] ?? raw;
    const clean = cut.replace(/\s+/g, ' ').trim();
    return clean.length > 12 ? clean.slice(0, 2_000) : undefined;
}

/** How many companies the directory says match this lookup, when it says so. */
export function extractResultTotal(html: string): number | undefined {
    const match = /Showing\s+[\d,]+\s*[-–]\s*[\d,]+\s+of\s+([\d,]+)/i.exec(html);
    return match ? parseCount(match[1]) : undefined;
}

// ── Company profile pages ─────────────────────────────────────────────────

interface ProfileLd {
    name?: string;
    sameAs?: string | string[];
    description?: string;
    priceRange?: string;
    telephone?: string;
    foundingDate?: string;
    image?: string;
    aggregateRating?: { ratingValue?: string; reviewCount?: string };
    address?: {
        streetAddress?: string;
        addressLocality?: string;
        addressRegion?: string;
        postalCode?: string;
        addressCountry?: string;
    };
    hasOfferCatalog?: { itemListElement?: { itemOffered?: { name?: string } }[] };
    hasCertification?: { name?: string } | { name?: string }[];
    hasCredential?: ({ name?: string } | undefined)[];
}

function firstLd($: cheerio.CheerioAPI): ProfileLd | null {
    const raw = $('script[type="application/ld+json"]').first().text();
    if (!raw) return null;
    try {
        const parsed = JSON.parse(raw) as unknown;
        const candidates = Array.isArray(parsed) ? parsed : [parsed];
        for (const candidate of candidates) {
            if (!candidate || typeof candidate !== 'object') continue;
            const typed = candidate as ProfileLd & { '@type'?: string };
            if (typed['@type'] && /Business|Organization/i.test(String(typed['@type']))) return typed;
        }
        return (candidates[0] as ProfileLd) ?? null;
    } catch {
        return null;
    }
}

/** The company's own website, as published on the profile. */
function websiteFromLd(ld: ProfileLd | null): string | undefined {
    const sameAs = ld?.sameAs;
    const values = Array.isArray(sameAs) ? sameAs : sameAs ? [sameAs] : [];
    const site = values.find((url) => /^https?:\/\//i.test(url) && !/clutch\.co/i.test(url));
    return site ? site.replace(/\/+$/, '') : undefined;
}

/** Published rating breakdown (quality / schedule / cost / willingness to refer). */
export function parseRatingBreakdown($: cheerio.CheerioAPI): RatingBreakdown | undefined {
    const out: RatingBreakdown = {};
    const overall = parseRating(text($('.profile-header .sg-rating__number').first()));
    if (overall !== undefined) out.overall = overall;

    $('.profile-review__rating-metrics dl').each((_, dl) => {
        const $dl = $(dl);
        const label = $dl.find('dt').first().text().replace(/\s+/g, ' ').trim().toLowerCase();
        const value = parseRating($dl.find('dd').first().text().trim());
        if (value === undefined) return;
        if (label.includes('quality')) out.quality = value;
        else if (label.includes('schedule')) out.schedule = value;
        else if (label.includes('cost')) out.cost = value;
        else if (label.includes('refer')) out.willingToRefer = value;
    });

    return Object.keys(out).length ? out : undefined;
}

/** Every office the company lists on its profile. */
export function parseOffices($: cheerio.CheerioAPI): OfficeRecord[] | undefined {
    const offices: OfficeRecord[] = [];
    $('.profile-locations--item').each((_, el) => {
        const $item = $(el);
        const label = text($item.find('.location-button'));
        const $address = $item.find('address.detailed-address, address').first();
        const spans = $address
            .children('span')
            .map((__, span) =>
                $(span)
                    .text()
                    .replace(/\u00a0/g, ' ')
                    .replace(/\s+/g, ' ')
                    .trim(),
            )
            .get()
            .filter(Boolean);

        // The place line nests its own spans (city / region / country) — read
        // those first, because a flat read collapses them into one string and
        // misfiles the country as the city. Fall back to the flat piece when a
        // profile does not nest them.
        const nested = $address
            .find('span span')
            .map((__, span) =>
                $(span)
                    .text()
                    .replace(/\u00a0/g, ' ')
                    .replace(/\s+/g, ' ')
                    .trim(),
            )
            .get()
            .filter(Boolean)
            .flatMap((value) => value.split(',').map((part) => part.trim()))
            .filter(Boolean);

        const isPostal = (value: string | undefined) => Boolean(value && /^\d{4,6}(-\d{4})?$/.test(value));
        const postalCode = spans.find((value) => isPostal(value));
        // The country is the last place part the address carries, not the first
        // — on a headquarters line the first is the city and the region.
        const addressCountry = nested.length
            ? nested[nested.length - 1]
            : spans
                  .slice(1)
                  .filter((value) => !isPostal(value))
                  .pop();
        const isHeadquarters = /headquarters|hq/i.test(label || '');

        // The place itself lives in the office's own label ("Los Angeles, CA",
        // "Dubai, United Arab Emirates"); the address block carries the street,
        // the postal code, and the country. Only the headquarters label is a
        // role rather than a place, so its place comes from the address.
        const placeParts = isHeadquarters
            ? (nested.length ? nested : (spans[1] ?? '').split(',').map((part) => part.trim()))
            : (label || '')
                  .split(',')
                  .map((part) => part.trim())
                  .filter(Boolean);

        // "City, ST" leaves the country to the address; "City, Country" does not.
        const isRegionCode = (value: string | undefined) => Boolean(value && /^[A-Z]{2,3}$/.test(value));
        const [first, second] = placeParts;
        const office: OfficeRecord = {
            city: first || undefined,
            state: isRegionCode(second) ? second : undefined,
            country: isRegionCode(second) ? addressCountry : second || addressCountry,
            postalCode,
            address: spans[0]?.trim() || undefined,
            phone: text($item.find('a.tel')) || undefined,
            employees: text($item.find('p.location_element.employees')),
            isHeadquarters,
        };
        if (Object.values(office).some(Boolean)) offices.push(office);
    });
    return offices.length ? offices : undefined;
}

/**
 * Full company details from a profile page.
 * Never throws on a missing section — every field is optional.
 */
export function parseCompanyProfile(html: string): Partial<CompanyRecord> {
    const $ = cheerio.load(html);
    const ld = firstLd($);
    const out: Partial<CompanyRecord> = {};

    out.name = ld?.name || text($('.profile-header__title, h1').first());
    out.tagline = text($('.profile-summary__tagline').first());
    out.description = ld?.description?.trim() || text($('.profile-summary__text').first());
    out.website = websiteFromLd(ld);
    out.phone = ld?.telephone || text($('a.tel').first());
    out.logoUrl =
        ld?.image || attr($('.profile-header__logotype img, .profile_sidebar__logotype-img').first(), 'src');

    const founded = parseCount(ld?.foundingDate);
    if (founded !== undefined && founded > 1800) out.foundedYear = founded;

    const hourlyRate = text($('.profile-metrics__value--hourly-rate').first()) || ld?.priceRange;
    if (hourlyRate) {
        out.hourlyRate = hourlyRate;
        const band = parseBand(hourlyRate.replace(/\$\s*/g, '').replace(/\/hr/i, ''));
        out.hourlyRateMin = band.min;
        out.hourlyRateMax = band.max;
    }

    const minProjectSize = text($('.profile-metrics__value--project-size').first());
    if (minProjectSize) {
        out.minProjectSize = minProjectSize;
        out.minProjectSizeValue = parseMoney(minProjectSize);
    }

    out.rating =
        parseRating(ld?.aggregateRating?.ratingValue) ??
        parseRating(text($('.profile-header .sg-rating__number').first()));
    out.reviewCount =
        parseCount(ld?.aggregateRating?.reviewCount) ||
        parseCount(text($('.profile-header .sg-rating__reviews').first()));

    const services = dedupe(
        (ld?.hasOfferCatalog?.itemListElement ?? [])
            .map((entry) => entry.itemOffered?.name)
            .concat(
                $('.profile-services__item, .profile-services-list-item')
                    .map((_, el) => $(el).text())
                    .get(),
            ),
    );
    if (services.length) out.services = services;

    const badgeList = Array.isArray(ld?.hasCertification)
        ? ld.hasCertification
        : ld?.hasCertification
          ? [ld.hasCertification]
          : [];
    const certifications = dedupe(
        badgeList.map((entry) => entry?.name).concat((ld?.hasCredential ?? []).map((entry) => entry?.name)),
    );
    if (certifications.length) out.certifications = certifications;

    const verificationLevel = text($('.profile-summary__verified-mark').first());
    if (verificationLevel) {
        out.verificationLevel = verificationLevel;
        out.verified = true;
    }

    const address = ld?.address;
    if (address && Object.values(address).some(Boolean)) {
        out.address = {
            street: address.streetAddress,
            city: address.addressLocality?.split(',')[0]?.trim(),
            state: address.addressRegion,
            postalCode: address.postalCode,
            country: address.addressCountry,
        };
    }

    const breakdown = parseRatingBreakdown($);
    if (breakdown) out.reviewBreakdown = breakdown;

    const offices = parseOffices($);
    if (offices) {
        out.offices = offices;
        const hq = offices.find((office) => office.isHeadquarters) ?? offices[0];
        if (hq) out.location = dedupe([hq.city, hq.state].filter(Boolean) as string[]).join(', ') || undefined;

        // The widest office band is the best team-size signal the profile carries.
        const bands = offices.map((office) => parseBand(office.employees)).filter((band) => band.max !== undefined);
        if (bands.length) {
            const widest = bands.reduce((best, band) => ((band.max ?? 0) > (best.max ?? 0) ? band : best), bands[0]!);
            out.employees = `${widest.min ?? 1} - ${widest.max}`;
            out.employeesMin = widest.min;
            out.employeesMax = widest.max;
        }
    }

    if (out.location) {
        const [city, state] = out.location.split(',').map((part) => part.trim());
        out.address = { city, state, ...(out.address ?? {}) };
    }

    return out;
}

// ── Client reviews ────────────────────────────────────────────────────────

/** Published client reviews from a profile page, in the order the page lists them. */
export function parseReviews(html: string): ReviewRecord[] {
    const $ = cheerio.load(html);
    const reviews: ReviewRecord[] = [];

    $('.profile-review').each((_, el) => {
        const $card = $(el);
        const metrics: RatingBreakdown = {};
        $card.find('.profile-review__rating-metrics dl').each((__, dl) => {
            const $dl = $(dl);
            const label = $dl.find('dt').first().text().replace(/\s+/g, ' ').trim().toLowerCase();
            const value = parseRating($dl.find('dd').first().text().trim());
            if (value === undefined) return;
            if (label.includes('quality')) metrics.quality = value;
            else if (label.includes('schedule')) metrics.schedule = value;
            else if (label.includes('cost')) metrics.cost = value;
            else if (label.includes('refer')) metrics.willingToRefer = value;
        });

        // Project size and length are the last two data items on the card.
        const dataItems = $card
            .find('li.data--item')
            .map((__, item) => $(item).text().replace(/\s+/g, ' ').trim())
            .get()
            .filter(Boolean);

        const review: ReviewRecord = {
            reviewId: $card.attr('data-review-id') || undefined,
            title: text($card.find('.profile-review__header h3').first()),
            rating: parseRating(text($card.find('.sg-rating__number').first())),
            date: text($card.find('.profile-review__date').first()),
            reviewer: text($card.find('.reviewer_position').first()),
            reviewerName: text($card.find('.reviewer_card--name').first()),
            verified: $card.find('.profile-review__reviewer-verification-badge').length > 0,
            metrics: Object.keys(metrics).length ? metrics : undefined,
            services: dedupe(
                $card.find('.profile-review__data-item').map((__, s) => $(s).text()).get(),
                20,
            ),
            projectSize: dataItems.length >= 3 ? dataItems[dataItems.length - 2] : undefined,
            projectLength: dataItems.length >= 3 ? dataItems[dataItems.length - 1] : undefined,
            summary: text($card.find('.profile-review__text, .profile-review__summary').first()),
            quote: text($card.find('.profile-review__quote p').first()),
        };

        if (review.services?.length === 0) delete review.services;
        if (!review.title && !review.quote && !review.summary) return;
        reviews.push(review);
    });

    return reviews;
}

/** How many reviews the profile says exist in total, when it says so. */
export function extractReviewTotal(html: string): number | undefined {
    const shown = /Showing\s+[\d,]+[-–][\d,]+\s+of\s+([\d,]+)\s+Reviews/i.exec(html);
    if (shown) return parseCount(shown[1]);
    const ldMatch = /"reviewCount"\s*:\s*"?([\d,]+)"?/.exec(html);
    return ldMatch ? parseCount(ldMatch[1]) : undefined;
}

/**
 * The next page of reviews the profile offers, or undefined when this is the
 * last one.
 *
 * Read from the numbered page links rather than the "next" control: the next
 * control ships as a template anchor that is still marked as unavailable on
 * pages that plainly have more reviews, so it cannot be trusted.
 */
export function nextReviewPage(html: string, currentPage: number): number | undefined {
    let highest = 0;
    for (const match of html.matchAll(/[?&]page=(\d+)#reviews/g)) {
        const page = Number.parseInt(match[1]!, 10);
        if (Number.isFinite(page) && page > highest) highest = page;
    }
    return highest > currentPage ? currentPage + 1 : undefined;
}

// ── Merge helper ─────────────────────────────────────────────────────────

/**
 * Merge a partial into a row, filling only fields the patch actually carries.
 * The row itself is never replaced, so a thin patch can never erase data.
 */
export function mergeRecord<T extends object>(base: T, patch: Partial<T>): T {
    const out = { ...base } as Record<string, unknown>;
    for (const [key, value] of Object.entries(patch as Record<string, unknown>)) {
        if (value === undefined || value === null) continue;
        if (Array.isArray(value) && value.length === 0) continue;
        if (typeof value === 'string' && value.trim() === '') continue;
        if (typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0) continue;
        const current = out[key];
        // Objects merge field-by-field so a later pass adds to a partial address
        // instead of overwriting it.
        if (
            current &&
            typeof current === 'object' &&
            !Array.isArray(current) &&
            typeof value === 'object' &&
            !Array.isArray(value)
        ) {
            out[key] = { ...(current as object), ...(value as object) };
            continue;
        }
        out[key] = value;
    }
    return out as unknown as T;
}
