import { buildBizPhotosUrl, buildBizUrl } from '../config/locales.js';
import {
    PHOTOS_PER_HTML_PAGE,
    parseBusinessPhotosHtml,
    photosCategoryToTab,
    sortParsedPhotos,
    toBusinessPhotoRecord,
} from '../parsers/businessPhotos.js';
import { parseBusinessDetails } from '../parsers/businessDetails.js';
import type { ActorInput, PhotosSortBy, RunContext } from '../types.js';
import { applyPhotoFilters, photoFiltersFromInput } from '../utils/filters.js';
import type { YelpClient } from '../utils/yelpClient.js';
import { nowIso, parseBizIdFromUrl } from '../utils/parsing.js';
import { PHOTO_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';

interface PhotoTarget {
    businessUrl: string;
    photosUrl: string;
    encBizId: string | null;
    alias: string | null;
}

function collectTargets(input: ActorInput, locale: string): PhotoTarget[] {
    const targets: PhotoTarget[] = [];
    const selectedTab = photosCategoryToTab(input.photosCategory);

    for (const encBizId of input.photosEncBizIds ?? []) {
        const trimmed = encBizId.trim();
        if (!trimmed) continue;
        const businessUrl = buildBizUrl(trimmed, locale);
        targets.push({
            businessUrl,
            photosUrl: buildBizPhotosUrl(trimmed, locale, { tab: selectedTab ?? undefined }),
            encBizId: trimmed,
            alias: null,
        });
    }

    for (const rawUrl of input.photosBusinessUrls ?? []) {
        const businessUrl = buildBizUrl(rawUrl, locale);
        const alias = parseBizIdFromUrl(businessUrl);
        targets.push({
            businessUrl,
            photosUrl: buildBizPhotosUrl(businessUrl, locale, { tab: selectedTab ?? undefined }),
            encBizId: null,
            alias,
        });
    }

    const seen = new Set<string>();
    return targets.filter((target) => {
        const key = target.encBizId ?? target.photosUrl;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });
}

function sessionKeyForPhotos(target: PhotoTarget): string {
    return `photos_${target.encBizId ?? target.alias ?? target.businessUrl}`;
}

async function fetchContact(
    input: ActorInput,
    client: YelpClient,
    target: PhotoTarget,
): Promise<{ name: string | null; phone: string | null; website: string | null; encBizId: string | null }> {
    if (input.photosIncludeBusinessContact === false) {
        return { name: null, phone: null, website: null, encBizId: target.encBizId };
    }
    try {
        const html = await client.fetchHtml(target.businessUrl, {
            sessionKey: `${sessionKeyForPhotos(target)}_biz`,
            referer: `${client.getAccessLocale().includes('yelp.') ? '' : 'https://www.yelp.com'}/`,
        });
        const details = parseBusinessDetails(null, { html, url: target.businessUrl });
        return {
            name: details?.name ?? null,
            phone: details?.phone ?? null,
            website: details?.website ?? null,
            encBizId: details?.encBizId ?? target.encBizId,
        };
    } catch {
        return { name: null, phone: null, website: null, encBizId: target.encBizId };
    }
}

async function processTarget(
    input: ActorInput,
    client: YelpClient,
    ctx: RunContext,
    target: PhotoTarget,
): Promise<void> {
    const locale = client.locale;
    const filters = photoFiltersFromInput(input);
    const maxPerBusiness = Math.min(Math.max(input.photosMaxPerBusiness ?? 20, 1), 100);
    const includeContact = input.photosIncludeBusinessContact !== false;
    const includeUserInfo = input.photosIncludeUserInfo === true;
    const sortBy: PhotosSortBy = input.photosSortBy ?? 'newest';
    const selectedTab = photosCategoryToTab(input.photosCategory);
    const sessionKey = sessionKeyForPhotos(target);

    ctx.log.info(`Business Photos: ${target.photosUrl}`);

    const contact = await fetchContact(input, client, target);
    const resultsPerPage = Math.min(PHOTOS_PER_HTML_PAGE, maxPerBusiness);

    let savedCount = 0;
    let htmlStart = 0;
    let pageNumber = 0;
    let position = 1;
    const maxPages = Math.ceil(maxPerBusiness / resultsPerPage) + 5;

    while (savedCount < maxPerBusiness && pageNumber < maxPages) {
        pageNumber += 1;

        const url =
            htmlStart > 0
                ? `${target.photosUrl}${target.photosUrl.includes('?') ? '&' : '?'}start=${htmlStart}`
                : target.photosUrl;

        let feed;
        try {
            const html = await client.fetchHtml(url, {
                sessionKey,
                referer: target.businessUrl,
                locale: client.getAccessLocale(),
            });
            feed = parseBusinessPhotosHtml(html, {
                includeUserInfo,
                category: selectedTab,
                startPosition: position,
            });
        } catch (error) {
            const message = error instanceof Error ? error.message : String(error);
            ctx.log.warning(`HTML photo gallery failed for ${target.photosUrl}: ${message}`);
            break;
        }

        if (!feed.photos.length) {
            if (pageNumber === 1) ctx.log.warning(`No photos returned for ${target.photosUrl}`);
            break;
        }

        ctx.log.info(`Business Photos: page ${pageNumber}, ${feed.photos.length} photo(s)`);

        const sorted = sortParsedPhotos(feed.photos, sortBy);

        for (const parsed of sorted) {
            if (savedCount >= maxPerBusiness) break;

            const record = toBusinessPhotoRecord(
                parsed,
                locale,
                nowIso(),
                target.photosUrl,
                includeContact
                    ? { businessName: contact.name, businessPhone: contact.phone, businessWebsite: contact.website }
                    : { businessName: null, businessPhone: null, businessWebsite: null },
                includeUserInfo,
                includeContact,
            );

            if (!record.encBizId && contact.encBizId) record.encBizId = contact.encBizId;

            if (!applyPhotoFilters(record, filters, ctx.filterStats)) continue;

            const canContinue = await ctx.pushData(record);
            if (!canContinue) return;
            savedCount += 1;
            position += 1;
        }

        if (savedCount >= maxPerBusiness) break;
        if (!feed.pageInfo.hasNextPage) break;
        htmlStart += feed.photos.length;
    }

    ctx.log.info(`Business Photos: saved ${savedCount} photo(s) for ${target.photosUrl}`);
}

export async function runBusinessPhotos(
    input: ActorInput,
    client: YelpClient,
    ctx: RunContext,
): Promise<void> {
    const targets = collectTargets(input, client.locale);

    if (!targets.length) {
        ctx.log.warning('Business Photos enabled but no valid targets — skipping');
        return;
    }

    ctx.log.info(`Business Photos: ${targets.length} target(s)`);

    await mapWithConcurrency(targets, PHOTO_CONCURRENCY, async (target) => {
        try {
            await processTarget(input, client, ctx, target);
        } catch (error) {
            ctx.log.warning(`Business Photos failed for ${target.photosUrl}: ${error instanceof Error ? error.message : String(error)}`);
        }
    });

    ctx.log.info(`Business Photos: finished ${targets.length} target(s)`);
}
