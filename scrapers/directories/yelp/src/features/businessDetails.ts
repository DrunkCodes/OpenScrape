import { buildBizUrl, resolveAccessLocale } from '../config/locales.js';
import { parseBusinessDetails, type ParsedBusinessDetails } from '../parsers/businessDetails.js';
import type { ActorInput, BusinessDetailsRecord, RunContext } from '../types.js';
import { businessFiltersFromInput, applyBusinessFilters } from '../utils/filters.js';
import { enrichContactProfile } from '../utils/contactEnrichment.js';
import type { YelpClient } from '../utils/yelpClient.js';
import { buildBusinessProfileCore } from '../utils/profileNormalizer.js';
import { parseBizIdFromUrl, nowIso } from '../utils/parsing.js';
import { DETAIL_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';

interface BusinessTarget {
    url: string;
    encBizId: string | null;
    alias: string | null;
}

function uniqueTargets(targets: BusinessTarget[]): BusinessTarget[] {
    const seen = new Set<string>();
    const result: BusinessTarget[] = [];
    for (const target of targets) {
        const key = target.encBizId ?? target.url;
        if (seen.has(key)) continue;
        seen.add(key);
        result.push(target);
    }
    return result;
}

function collectTargets(input: ActorInput, locale: string): BusinessTarget[] {
    const targets: BusinessTarget[] = [];

    for (const encBizId of input.encBizIds ?? []) {
        const trimmed = encBizId.trim();
        if (!trimmed) continue;
        targets.push({ url: buildBizUrl(trimmed, locale), encBizId: trimmed, alias: null });
    }

    for (const alias of input.businessAliases ?? []) {
        const trimmed = alias.trim();
        if (!trimmed) continue;
        const url = buildBizUrl(trimmed, locale);
        targets.push({ url, encBizId: null, alias: parseBizIdFromUrl(url) ?? trimmed });
    }

    for (const rawUrl of input.businessUrls ?? []) {
        const url = buildBizUrl(rawUrl, locale);
        targets.push({ url, encBizId: null, alias: parseBizIdFromUrl(url) });
    }

    return uniqueTargets(targets);
}

function parseOptionsFromInput(input: ActorInput) {
    return {
        includeHours: input.includeHours !== false,
        includeAmenities: input.includeAmenities !== false,
        includePhotos: input.includePhotos === true,
        includeMenu: input.includeMenu === true,
        includeRatingDistribution: input.includeRatingDistribution !== false,
        includeSocialLinks: input.includeSocialLinks !== false,
        includeServiceArea: input.includeServiceArea === true,
        includePaymentMethods: input.includePaymentMethods === true,
    };
}

function toBusinessDetailsRecord(
    core: ReturnType<typeof buildBusinessProfileCore>,
    details: ParsedBusinessDetails,
    locale: string,
): BusinessDetailsRecord {
    return {
        ...core,
        featureType: 'business_details',
        locale,
        scrapedAt: nowIso(),
        hours: details.hours ?? [],
        isOpenNow: details.isOpenNow ?? null,
        amenities: details.amenities ?? [],
        serviceArea: details.serviceArea ?? null,
        paymentMethods: details.paymentMethods ?? null,
        socialLinks: details.socialLinks ?? [],
        ratingDistribution: details.ratingDistribution ?? null,
        yearEstablished: details.yearEstablished ?? null,
        yearsInBusiness: details.yearsInBusiness ?? null,
        photoUrls: details.photoUrls ?? [],
        logoUrl: details.logoUrl ?? null,
        menuUrl: details.menuUrl ?? null,
        menuItems: details.menuItems ?? null,
        platformAttributes: details.platformAttributes ?? {},
        ownerName: details.ownerName ?? null,
        bookingUrl: details.bookingUrl ?? null,
    };
}

async function processTarget(
    input: ActorInput,
    client: YelpClient,
    ctx: RunContext,
    target: BusinessTarget,
    parseOptions: ReturnType<typeof parseOptionsFromInput>,
): Promise<boolean> {
    const filters = businessFiltersFromInput(input);
    const locale = client.locale;
    const sessionKey = input.leadGenSessionKeyPrefix?.trim() || `details_${target.encBizId ?? target.alias ?? target.url}`;

    ctx.log.info(`Business Details: ${target.url}`);

    const html = await client.fetchHtml(target.url, {
        sessionKey,
        referer: `${resolveBase(locale)}/`,
    });

    const parsed = parseBusinessDetails(null, { html, url: target.url, ...parseOptions });
    if (!parsed) {
        ctx.log.warning(`No business details parsed for ${target.url}`);
        return true;
    }

    const includeEmail = input.includeEmailFromWebsite === true;
    const enriched = await enrichContactProfile(
        { ...parsed, url: parsed.url || target.url, yelpProfileUrl: parsed.yelpProfileUrl || target.url },
        {
            includeEmailFromWebsite: includeEmail,
            emailMaxContactPages: input.emailMaxContactPages,
            emailTimeoutSeconds: input.emailTimeoutSeconds,
            proxyUrl: client.getProxyUrl(),
            referer: target.url,
            log: (msg) => ctx.log.info(msg),
        },
    );

    const record = toBusinessDetailsRecord(enriched, parsed, locale);
    if (!applyBusinessFilters(record, filters, ctx.filterStats)) {
        ctx.log.info(`Filtered out business details row: ${record.name} (${target.url})`);
        return true;
    }

    return ctx.pushData(record);
}

function resolveBase(locale: string): string {
    return resolveAccessLocale(locale).baseUrl;
}

export async function runBusinessDetails(
    input: ActorInput,
    client: YelpClient,
    ctx: RunContext,
): Promise<void> {
    const targets = collectTargets(input, client.locale);

    if (!targets.length) {
        ctx.log.warning('Business Details enabled but no valid targets — skipping');
        return;
    }

    const parseOptions = parseOptionsFromInput(input);
    ctx.log.info(`Business Details: ${targets.length} target(s)`);

    let stopped = false;
    await mapWithConcurrency(targets, DETAIL_CONCURRENCY, async (target) => {
        if (stopped) return;
        try {
            const canContinue = await processTarget(input, client, ctx, target, parseOptions);
            if (!canContinue) stopped = true;
        } catch (error) {
            ctx.log.warning(`Business Details failed for ${target.url}: ${error instanceof Error ? error.message : String(error)}`);
        }
    });

    ctx.log.info(`Business Details: finished ${targets.length} target(s)`);
}
