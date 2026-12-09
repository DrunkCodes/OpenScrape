/**
 * Search law firms by practice area and location.
 * Same SERP layout as lawyer search; rows are tagged as firm results.
 *
 * Speed model (matches the reference actor): independent search tasks run in
 * parallel, and within each batch the lead-detail work is pipelined — bounded
 * profile reads, then contact hunts in their own wider pool.
 */
import * as cheerio from 'cheerio';
import type { FindLawClient } from '../utils/findlawClient.js';
import type { FindFirmRecord, NormalizedInput, RunContext } from '../types.js';
import { emptyFirmRecord } from '../types.js';
import type { RunState } from '../utils/runState.js';
import {
    mapWithConcurrency,
    LEAD_DETAIL_CONCURRENCY,
    SEARCH_TASK_CONCURRENCY,
    SITE_VISIT_CONCURRENCY,
} from '../utils/concurrency.js';
import { parseFirmProfile } from './firmProfile.js';
import { applySiteContacts, visitSite } from '../utils/siteVisit.js';
import { describeCombination } from '../utils/combinationLimits.js';
import { isDirectoryOwned } from '../utils/domains.js';
import { discoverCitiesUnder, withDepth } from '../utils/stateCities.js';
import { mapPracticeArea } from './searchLawyers.js';
import { toPlaceName, toStateCode } from '../utils/usStates.js';

type Combo = import('../types.js').SearchTask;

/** Most city pages a statewide task reads at once. */
const STATE_CITY_BATCH = 4;
/** Roughly how many listings one city page yields — used to size a read batch. */
const CITY_PAGE_YIELD = 25;

export async function runSearchFirmsFeature(
    input: NormalizedInput,
    client: FindLawClient,
    ctx: RunContext,
    state: RunState,
): Promise<void> {
    const combinations: Combo[] = input.firmSearchTasks;
    const maxDepth = input.firmSearchDepth;
    const enrich = input.enableLeadDetails;

    if (!combinations.length) {
        ctx.log.warning('Firm search: no search tasks specified — skipping.');
        return;
    }

    ctx.log.info(
        `Firm search: ${combinations.length} task(s), up to ${SEARCH_TASK_CONCURRENCY} in parallel, ` +
            `${LEAD_DETAIL_CONCURRENCY} profiles and ${SITE_VISIT_CONCURRENCY} contact hunts at a time` +
            (enrich ? ', lead details ON' : ''),
    );

    await mapWithConcurrency(combinations, SEARCH_TASK_CONCURRENCY, async (combo, comboIndex) => {
        if (!state.canContinue()) return;

        const limit = combo.maxResults;
        const label = `task ${comboIndex + 1}/${combinations.length} (${describeCombination(combo)})`;
        let pushed = 0;

        const read = async (url: string): Promise<FindFirmRecord[] | null> => {
            try {
                const $ = await client.fetchCheerio(url, { expect: 'FindLaw' });
                return parseFirmListings($, url).filter(
                    (r) => !!r.name && !!r.url && !/support|help|search/i.test(r.name as string),
                );
            } catch {
                ctx.log.error('Firm search: a results batch could not be read — moving on.');
                return null;
            }
        };

        if (combo.city) {
            for (let depth = 1; depth <= maxDepth; depth++) {
                if (!state.canContinue()) return;
                if (pushed >= limit) {
                    ctx.log.info(`Firm search: ${label} — task limit reached (${pushed}/${limit}).`);
                    return;
                }
                ctx.log.info(`Firm search: ${label} — reading results (depth ${depth}, cap ${limit})…`);

                const listings = await read(buildFirmSearchUrl(combo.practiceArea, combo.state, combo.city, depth));
                if (!listings) break;
                if (!listings.length) {
                    ctx.log.info('Firm search: no further results for this task — moving on.');
                    break;
                }

                const rows = await enrichAndPushFirms(listings, limit - pushed, client, ctx, state, enrich);
                pushed += rows;
                ctx.log.info(
                    `Firm search: ${label} depth ${depth} — ` +
                        `${listings.length} found, ${rows} pushed (${pushed}/${limit} for this task)`,
                );
            }
            return;
        }

        // Statewide: the state page lists its cities, so work through them.
        const cityUrls = await discoverCitiesUnder(
            client,
            buildFirmSearchUrl(combo.practiceArea, combo.state, undefined, 1),
        );
        if (!cityUrls.length) {
            ctx.log.warning(
                'Firm search: this state has no city-level results — add a City to the task and try again.',
            );
            return;
        }
        ctx.log.info(`Firm search: ${label} — ${cityUrls.length} cities in this state (cap ${limit})`);

        for (let depth = 1; depth <= maxDepth; depth++) {
            const carried = pushed;
            for (let i = 0; i < cityUrls.length; i += STATE_CITY_BATCH) {
                if (!state.canContinue()) return;
                if (pushed >= limit) {
                    ctx.log.info(`Firm search: ${label} — task limit reached (${pushed}/${limit}).`);
                    return;
                }

                // Read only as many city pages as the remaining allowance needs.
                const want = Math.max(1, Math.ceil((limit - pushed) / CITY_PAGE_YIELD));
                const batch = cityUrls.slice(i, i + Math.min(STATE_CITY_BATCH, want));
                ctx.log.info(
                    `Firm search: ${label} — pass ${depth}: reading ${batch.length} city page(s) (${pushed}/${limit})…`,
                );

                const sets = await mapWithConcurrency(batch, batch.length, (cityUrl) =>
                    read(withDepth(cityUrl, depth)),
                );
                const listings = sets.filter((s): s is FindFirmRecord[] => !!s).flat();
                const rows = await enrichAndPushFirms(listings, limit - pushed, client, ctx, state, enrich);
                pushed += rows;
                ctx.log.info(
                    `Firm search: ${label} — pass ${depth}: ${listings.length} found, ${rows} pushed ` +
                        `(${pushed}/${limit} for this task)`,
                );
            }
            ctx.log.info(
                `Firm search: ${label} — statewide pass ${depth} complete (${pushed}/${limit} for this task)`,
            );
            // Nothing new at this depth anywhere in the state: going deeper would
            // repeat the same walk for nothing.
            if (pushed === carried) {
                ctx.log.info('Firm search: no further results for this task — moving on.');
                return;
            }
        }
    });
}

/** Two overlapped stages, as in lawyer search: bounded profile reads, then contact hunts. */
async function enrichAndPushFirms(
    listings: FindFirmRecord[],
    budget: number,
    client: FindLawClient,
    ctx: RunContext,
    state: RunState,
    enrich: boolean,
): Promise<number> {
    const candidates = listings.slice(0, Math.max(1, Math.min(state.remaining(), budget)));

    // Stage-by-stage progress: lead details are where a batch's time goes, so
    // they are never left silent while the run works.
    if (enrich) {
        ctx.log.info(`Lead details: reading ${candidates.filter((r) => r.url).length} firm profile(s)…`);
    }

    const prepared = enrich
        ? await mapWithConcurrency(candidates, LEAD_DETAIL_CONCURRENCY, async (record) => {
              if (!state.canContinue() || !record.url) return record;
              try {
                  const $p = await client.fetchCheerio(record.url, { expect: 'FindLaw' });
                  const detailed = parseFirmProfile($p, record.url);
                  const out: FindFirmRecord = { ...record, ...detailed, featureType: record.featureType };
                  if (record.phone && !out.phone) out.phone = record.phone;
                  if (record.name && !out.name) out.name = record.name;
                  out.enriched = true;
                  return out;
              } catch {
                  ctx.log.warning('Lead details unavailable for a firm — keeping the basic row.');
                  return record;
              }
          })
        : candidates;

    const visited = prepared.filter((r) => needsSiteVisit(r, enrich)).length;
    if (visited) {
        ctx.log.info(`Lead details: checking ${visited} firm website(s) for contact details…`);
    }

    const finished = await mapWithConcurrency(prepared, SITE_VISIT_CONCURRENCY, async (row) => {
        if (!state.canContinue()) return null;
        const dedupeKey = row.url ?? row.name ?? undefined;
        if (state.isDuplicate(dedupeKey)) return null;
        if (needsSiteVisit(row, enrich)) {
            applySiteContacts(row, await visitSite(client, row.website as string));
        }
        const ok = await ctx.pushData(row, dedupeKey);
        return ok ? row : null;
    });

    return finished.filter(Boolean).length;
}

function needsSiteVisit(row: FindFirmRecord, enrich: boolean): boolean {
    if (!enrich || !row.website) return false;
    return !(row.email && (row.socials?.length ?? 0) > 0);
}

function buildFirmSearchUrl(
    practiceArea: string | undefined,
    state: string,
    city: string | undefined,
    page: number,
): string {
    const slug = (s: string) =>
        s
            .trim()
            .toLowerCase()
            .replace(/&/g, 'and')
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '');
    const st = slug(state);
    const ci = city ? slug(city) : '';
    const pa = practiceArea ? mapPracticeArea(practiceArea) : '';
    const path =
        pa && st && ci
            ? `/${pa}/${st}/${ci}/`
            : pa && st
              ? `/${pa}/${st}/`
              : st && ci
                ? `/${st}/${ci}/`
                : `/${st}/`;
    let url = `https://lawyers.findlaw.com${path}`;
    if (page > 1) url += `?page=${page}`;
    return url;
}

/**
 * Parse one result set. Paid placements (`div.fl-serp-card`) and organic results
 * (`li.fl-serp-card`) both carry a title link — that link is the only element
 * with the name and the profile address, so rows without one are skipped.
 */
export function parseFirmListings($: cheerio.CheerioAPI, sourceUrl: string): FindFirmRecord[] {
    const results: FindFirmRecord[] = [];
    const seenUrls = new Set<string>();

    $('li.fl-serp-card, div.fl-serp-card').each((_: number, row: any) => {
        const $row = $(row);
        const titleLink = $row.find('a.fl-serp-card-title').first();
        const name = titleLink.text().replace(/\s+/g, ' ').trim();
        const href = titleLink.attr('href');
        const url = href
            ? href.startsWith('http')
              ? href.split('#')[0]
              : `https://lawyers.findlaw.com${href.split('#')[0]}`
            : null;
        if (!name || !url || seenUrls.has(url)) return;
        seenUrls.add(url);

        const record = emptyFirmRecord('firm_search', sourceUrl);
        record.name = name;
        record.url = url;

        // Location line, e.g. "123 Main St., Houston, TX 77002". A serving area
        // ("In Houston & Serving Texas Statewide") is not an address.
        const location = $row.find('div.fl-serp-card-location').first().text().replace(/\s+/g, ' ').trim();
        const street = location ? location.match(/^\d+[^,]*,\s*([A-Za-z .'-]+),\s*([A-Za-z]{2})\s*(\d{5})?/) : null;
        if (street && location.length < 200) {
            record.address = location;
            record.city = toPlaceName(street[1]);
            record.state = toStateCode(street[2]);
            if (street[3]) record.zipCode = street[3];
        }
        if (!record.state) {
            const pathMatch = url.match(/findlaw\.com\/([a-z0-9-]+)\/([a-z0-9-]+)\/[^/]+\/?$/i);
            if (pathMatch) {
                record.state = toStateCode(pathMatch[1].replace(/-/g, ' '));
                record.city = toPlaceName(pathMatch[2]);
            }
        }

        const speciality = $row.find('p.fl-serp-card-text span').first().text().replace(/\s+/g, ' ').trim();
        if (speciality && speciality.length < 80) {
            record.mainPracticeArea = speciality.replace(/\s+(lawyers?|attorneys?|law firms?)$/i, '');
        }

        const tel = $row.find('a.directory_phone, a[href^="tel:"]').first().attr('href') || '';
        if (tel.startsWith('tel:')) {
            const digits = tel.replace(/^tel:/i, '').replace(/\D/g, '');
            const d = digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits;
            if (d.length === 10) record.phone = `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
        }

        const webHref = $row.find('a.directory_website').first().attr('href');
        if (webHref && webHref.startsWith('http') && !isDirectoryOwned(webHref)) {
            record.website = webHref.split('?')[0].split('#')[0].replace(/\/$/, '');
            record.websites = [record.website];
        }

        const cardText = $row.text();
        record.freeConsultation = /free consultation/i.test(cardText);
        record.superLawyers = /super lawyers/i.test(cardText);

        results.push(record);
    });

    return results;
}
