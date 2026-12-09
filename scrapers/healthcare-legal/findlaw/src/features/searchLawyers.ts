/**
 * Search attorneys by practice area and location.
 *
 * Modern SERP layout: /{practice-area}/{state}/{city}/ with result batches.
 * Cards are parsed top-level only; optional lead details fetch each profile
 * for phone, email, website, and socials. Every matched attorney is pushed —
 * rows are never filtered by lead completeness.
 *
 * Speed model (matches the reference actor): independent search tasks run in
 * parallel, and within each batch the lead-detail work is pipelined — bounded
 * profile reads, then contact hunts in their own wider pool.
 */
import * as cheerio from 'cheerio';
import type { FindLawClient } from '../utils/findlawClient.js';
import type { FindLawyerRecord, NormalizedInput, RunContext } from '../types.js';
import { emptyLawyerRecord } from '../types.js';
import type { RunState } from '../utils/runState.js';
import {
    mapWithConcurrency,
    LEAD_DETAIL_CONCURRENCY,
    SEARCH_TASK_CONCURRENCY,
    SITE_VISIT_CONCURRENCY,
} from '../utils/concurrency.js';
import { parseLawyerProfile } from './lawyerProfile.js';
import { applySiteContacts, visitSite } from '../utils/siteVisit.js';
import { describeCombination } from '../utils/combinationLimits.js';
import { isDirectoryOwned } from '../utils/domains.js';
import { discoverCitiesUnder, withDepth } from '../utils/stateCities.js';
import { toPlaceName, toStateCode } from '../utils/usStates.js';

/** Map friendly aliases → directory slugs. */
const PRACTICE_ALIASES: Record<string, string> = {
    'personal-injury': 'personal-injury-plaintiff',
    'personal-injury-plaintiff': 'personal-injury-plaintiff',
    'car-accident': 'motor-vehicle-accidents-plaintiff',
    'motor-vehicle-accidents': 'motor-vehicle-accidents-plaintiff',
    'motor-vehicle-accidents-plaintiff': 'motor-vehicle-accidents-plaintiff',
    'criminal-defense': 'criminal-law',
    'criminal-law': 'criminal-law',
    divorce: 'divorce',
    'family-law': 'family-law',
    'dui-dwi': 'dui-dwi',
    'estate-planning': 'estate-planning',
    'medical-malpractice': 'medical-malpractice',
    'workers-compensation': 'workers-compensation',
    bankruptcy: 'bankruptcy-law',
    'bankruptcy-law': 'bankruptcy-law',
    immigration: 'immigration-law',
    'immigration-law': 'immigration-law',
    'real-estate': 'real-estate-law',
    'real-estate-law': 'real-estate-law',
};

const JUNK_NAME =
    /^(support|help|name search|by lawyer|by firm|search|find a lawyer|more|view all|next|previous|sponsored)$/i;

/** Most city pages a statewide task reads at once. */
const STATE_CITY_BATCH = 4;
/** Roughly how many listings one city page yields — used to size a read batch. */
const CITY_PAGE_YIELD = 25;

type Combo = import('../types.js').SearchTask;

export async function runSearchLawyersFeature(
    input: NormalizedInput,
    client: FindLawClient,
    ctx: RunContext,
    state: RunState,
): Promise<void> {
    const combinations: Combo[] = input.searchTasks;
    const maxDepth = input.searchDepth;
    const enrich = input.enableLeadDetails;

    if (!combinations.length) {
        ctx.log.warning('Lawyer search: no search tasks specified — skipping.');
        return;
    }

    ctx.log.info(
        `Lawyer search: ${combinations.length} task(s), up to ${SEARCH_TASK_CONCURRENCY} in parallel, ` +
            `${LEAD_DETAIL_CONCURRENCY} profiles and ${SITE_VISIT_CONCURRENCY} contact hunts at a time` +
            (enrich ? ', lead details ON' : ''),
    );

    // Independent search tasks are independent result sets — run them
    // concurrently. The push path is shared and stop-safe, so partial work is
    // always preserved when a cap or spending limit ends the run. Each task
    // also honours its own cap, so one market cannot eat the run.
    await mapWithConcurrency(combinations, SEARCH_TASK_CONCURRENCY, async (combo, comboIndex) => {
        if (!state.canContinue()) return;

        const limit = combo.maxResults;
        const label = `task ${comboIndex + 1}/${combinations.length} (${describeCombination(combo)})`;
        let pushed = 0;

        const read = async (url: string): Promise<FindLawyerRecord[] | null> => {
            try {
                const $ = await client.fetchCheerio(url, { expect: 'FindLaw' });
                return parseSerpCards($, url).filter(isRealListing);
            } catch {
                ctx.log.error('Lawyer search: a results batch could not be read — moving on.');
                return null;
            }
        };

        const take = async (listings: FindLawyerRecord[]): Promise<number> => {
            const budget = Math.max(1, Math.min(state.remaining(), limit - pushed));
            const rows = await enrichAndPush(listings, budget, client, ctx, state, enrich);
            pushed += rows;
            return rows;
        };

        if (combo.city) {
            // A named city — go deeper into that one market.
            for (let depth = 1; depth <= maxDepth; depth++) {
                if (!state.canContinue()) return;
                if (pushed >= limit) {
                    ctx.log.info(`Lawyer search: ${label} — task limit reached (${pushed}/${limit}).`);
                    return;
                }
                ctx.log.info(`Lawyer search: ${label} — reading results (depth ${depth}, cap ${limit})…`);

                const listings = await read(buildSearchUrl(combo.practiceArea, combo.state, combo.city, depth));
                if (!listings) break;
                if (!listings.length) {
                    ctx.log.info('Lawyer search: no further results for this task — moving on.');
                    break;
                }

                const rows = await take(listings);
                ctx.log.info(
                    `Lawyer search: ${label} depth ${depth} — ` +
                        `${listings.length} found, ${rows} pushed (${pushed}/${limit} for this task)`,
                );
            }
            return;
        }

        // No city given: a state-wide task fans out across the state's cities,
        // one result set each, so the run covers the whole state instead of
        // whichever single market happens to come first.
        const cityUrls = await discoverStateCities(client, ctx, combo);
        if (!cityUrls.length) {
            ctx.log.warning(
                'Lawyer search: this state has no city-level results — add a City to the task and try again.',
            );
            return;
        }
        ctx.log.info(`Lawyer search: ${label} — ${cityUrls.length} cities in this state (cap ${limit})`);

        for (let depth = 1; depth <= maxDepth; depth++) {
            const carried = pushed;
            for (let i = 0; i < cityUrls.length; i += STATE_CITY_BATCH) {
                if (!state.canContinue()) return;
                if (pushed >= limit) {
                    ctx.log.info(`Lawyer search: ${label} — task limit reached (${pushed}/${limit}).`);
                    return;
                }

                // Read only as many city pages as the remaining allowance needs:
                // one page carries dozens of listings, so a small cap is filled by
                // a single read instead of a walk through the whole state.
                const want = Math.max(1, Math.ceil((limit - pushed) / CITY_PAGE_YIELD));
                const batch = cityUrls.slice(i, i + Math.min(STATE_CITY_BATCH, want));
                ctx.log.info(
                    `Lawyer search: ${label} — pass ${depth}: reading ${batch.length} city page(s) (${pushed}/${limit})…`,
                );

                const sets = await mapWithConcurrency(batch, batch.length, (cityUrl) =>
                    read(withDepth(cityUrl, depth)),
                );
                const listings = sets.filter((s): s is FindLawyerRecord[] => !!s).flat();
                const rows = await take(listings);
                ctx.log.info(
                    `Lawyer search: ${label} — pass ${depth}: ${listings.length} found, ${rows} pushed ` +
                        `(${pushed}/${limit} for this task)`,
                );
            }
            ctx.log.info(
                `Lawyer search: ${label} — statewide pass ${depth} complete (${pushed}/${limit} for this task)`,
            );
            // Nothing new at this depth anywhere in the state: going deeper would
            // repeat the same walk for nothing.
            if (pushed === carried) {
                ctx.log.info('Lawyer search: no further results for this task — moving on.');
                return;
            }
        }
    });
}

/**
 * Lead details arrive in two overlapped stages, the way the reference actor
 * pipelines its work: the profile read is bounded to a few rows at a time, while
 * the contact hunt on the practice's own site — the slower half of a row — runs
 * in its own wider pool so it never queues behind profile reads. Rows are pushed
 * as they finish, and never more than the budget allows.
 */
async function enrichAndPush(
    listings: FindLawyerRecord[],
    budget: number,
    client: FindLawClient,
    ctx: RunContext,
    state: RunState,
    enrich: boolean,
): Promise<number> {
    const batch = listings.slice(0, Math.max(1, budget));

    // Progress is logged stage by stage so a long batch can never look like a
    // hung run — lead-detail work is where the wall time actually goes.
    if (enrich) {
        ctx.log.info(`Lead details: reading ${batch.filter((r) => r.url).length} profile(s)…`);
    }

    const prepared = enrich
        ? await mapWithConcurrency(batch, LEAD_DETAIL_CONCURRENCY, async (record) => {
              if (!state.canContinue() || !record.url) return record;
              try {
                  const $p = await client.fetchCheerio(record.url, { expect: 'FindLaw' });
                  const out = mergeLawyer(record, parseLawyerProfile($p, record.url));
                  out.enriched = true;
                  return out;
              } catch {
                  ctx.log.warning('Lead details unavailable for a profile — keeping the basic row.');
                  return record;
              }
          })
        : batch;

    // A row that already carries an email and social profiles has nothing left to
    // gain from a site visit, so it is not paid for.
    const visited = prepared.filter((r) => needsSiteVisit(r, enrich)).length;
    if (visited) {
        ctx.log.info(`Lead details: checking ${visited} website(s) for contact details…`);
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

function needsSiteVisit(row: FindLawyerRecord, enrich: boolean): boolean {
    if (!enrich || !row.website) return false;
    return !(row.email && (row.socials?.length ?? 0) > 0);
}

/**
 * A state on its own is an overview that lists the state's cities — the results
 * live one level down, so a statewide task works through those city pages.
 */
async function discoverStateCities(
    client: FindLawClient,
    ctx: RunContext,
    combo: Combo,
): Promise<string[]> {
    const stateUrl = buildSearchUrl(combo.practiceArea, combo.state, undefined, 1);
    const cities = await discoverCitiesUnder(client, stateUrl);
    if (!cities.length) {
        ctx.log.error('Lawyer search: the state overview could not be read — moving on.');
    }
    return cities;
}

export function mapPracticeArea(pa: string): string {
    const s = slugify(pa);
    return PRACTICE_ALIASES[s] || s;
}

function buildSearchUrl(
    practiceArea: string | undefined,
    state: string,
    city: string | undefined,
    page: number,
): string {
    const st = slugify(state);
    const ci = city ? slugify(city) : '';
    const pa = practiceArea ? mapPracticeArea(practiceArea) : '';

    let path: string;
    if (pa && st && ci) path = `/${pa}/${st}/${ci}/`;
    else if (pa && st) path = `/${pa}/${st}/`;
    else if (st && ci) path = `/${st}/${ci}/`;
    else path = `/${st}/`;

    let url = `https://lawyers.findlaw.com${path}`;
    if (page > 1) url += `?page=${page}`;
    return url;
}

function slugify(s: string): string {
    return s
        .trim()
        .toLowerCase()
        .replace(/&/g, 'and')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
}

export function isRealListing(r: FindLawyerRecord): boolean {
    if (!r.name || JUNK_NAME.test(r.name.trim())) return false;
    if (!r.url) return false;
    if (r.url.includes('/lawyer/help') || r.url.includes('name-search')) return false;
    if (r.url.includes('/profile/lawyer/a/') || r.url.includes('/profile/lawfirm/a/')) return false;
    if (/\/profile\//i.test(r.url) && r.name.length > 3) return true;
    return r.url.includes('findlaw.com') && r.name.length > 3;
}

function mergeLawyer(base: FindLawyerRecord, detailed: FindLawyerRecord): FindLawyerRecord {
    const out: FindLawyerRecord = { ...base };
    const prefer = [
        'phone',
        'email',
        'website',
        'websites',
        'firmName',
        'firmUrl',
        'address',
        'city',
        'state',
        'zipCode',
        'bio',
        'overview',
        'practiceAreas',
        'mainPracticeArea',
        'yearsExperience',
        'rating',
        'reviewCount',
        'profileImage',
        'awards',
        'honors',
        'languages',
        'socials',
    ] as const;

    for (const key of prefer) {
        const d = detailed[key];
        const b = out[key];
        if (d == null || d === '') continue;
        if (Array.isArray(d) && !d.length) continue;
        if (b == null || b === '' || (Array.isArray(b) && !b.length)) {
            (out as unknown as Record<string, unknown>)[key] = d;
        } else if (key === 'phone' || key === 'email' || key === 'website') {
            (out as unknown as Record<string, unknown>)[key] = d;
        }
    }
    if (detailed.freeConsultation != null) out.freeConsultation = detailed.freeConsultation;
    if (detailed.superLawyers != null) out.superLawyers = detailed.superLawyers;
    if (detailed.superLawyersCount != null) out.superLawyersCount = detailed.superLawyersCount;
    if (detailed.avPreeminent != null) out.avPreeminent = detailed.avPreeminent;
    if (detailed.leadCounsel != null) out.leadCounsel = detailed.leadCounsel;
    if (detailed.name && (!out.name || out.name.length < detailed.name.length)) {
        out.name = detailed.name;
    }
    return out;
}

/**
 * Parse one result set. A set mixes paid placements (`div.fl-serp-card`) with
 * organic results (`li.fl-serp-card`), and the title link is the only element
 * that carries both the name and the profile address — so rows are read from
 * that link and anything without one is skipped, never guessed at.
 */
export function parseSerpCards($: cheerio.CheerioAPI, sourceUrl: string): FindLawyerRecord[] {
    const results: FindLawyerRecord[] = [];
    const seenUrls = new Set<string>();

    $('li.fl-serp-card, div.fl-serp-card').each((_: number, row: any) => {
        const $row = $(row);
        const titleLink = $row.find('a.fl-serp-card-title').first();
        const name = cleanText(titleLink.text());
        const url = absUrl(titleLink.attr('href'));
        if (!name || !url || seenUrls.has(url)) return;
        seenUrls.add(url);

        const record = emptyLawyerRecord('lawyer_search', sourceUrl);
        record.name = name;
        record.url = url;

        const img = $row.find('img').first();
        record.profileImage = img.attr('src') || img.attr('data-src') || null;

        // Speciality line, e.g. "Personal Injury Lawyers"
        const speciality = cleanText($row.find('p.fl-serp-card-text span').first().text());
        if (speciality && speciality.length < 80) {
            record.mainPracticeArea = speciality.replace(/\s+(lawyers?|attorneys?)$/i, '');
        }

        // Location line, e.g. "123 Almeria Ave., Coral Gables, FL 33134". Rows
        // can instead carry a serving area ("In Miami & Serving Florida
        // Statewide"), which is not an address — those fall back to the profile
        // address for city and state.
        const location = cleanText($row.find('div.fl-serp-card-location').first().text());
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

        // Phone — prefer tel: digits over "Call Now" labels
        const phoneA = $row.find('a.directory_phone, a[href^="tel:"]').first();
        record.phone = extractPhone(phoneA.attr('href'), phoneA.text());

        // Website CTA — never the directory's own or a platform's link
        const webHref = $row.find('a.directory_website').first().attr('href');
        if (webHref && webHref.startsWith('http') && !isDirectoryOwned(webHref)) {
            record.website = cleanUrl(webHref);
            record.websites = [record.website];
        }

        const rowText = $row.text();
        record.freeConsultation = /free consultation/i.test(rowText);
        record.superLawyers = /super lawyers/i.test(rowText);
        const slMatch = rowText.match(/(\d+)\s*Super Lawyers/i);
        if (slMatch) record.superLawyersCount = parseInt(slMatch[1], 10);
        const expMatch = rowText.match(/(\d+)\s*Years?\s*(?:of\s*)?Experience/i);
        if (expMatch) record.yearsExperience = parseInt(expMatch[1], 10);
        const ratingMatch = rowText.match(/([\d.]+)\s*(?:out of|\/)\s*5/i);
        if (ratingMatch) record.rating = parseFloat(ratingMatch[1]);

        results.push(record);
    });

    return results;
}

function absUrl(href: string | undefined): string | null {
    if (!href) return null;
    if (href.startsWith('http')) return href.split('#')[0];
    if (href.startsWith('//')) return `https:${href.split('#')[0]}`;
    if (href.startsWith('/')) return `https://lawyers.findlaw.com${href.split('#')[0]}`;
    return null;
}

function cleanText(s: string | undefined): string {
    return (s || '').replace(/\s+/g, ' ').trim();
}

/** Drops tracking parameters and a trailing slash from a practice's site. */
function cleanUrl(url: string): string {
    return url.split('?')[0].split('#')[0].replace(/\/$/, '');
}

/** Normalize phone from tel: href or visible text; drop CTA labels. */
export function extractPhone(href?: string | null, text?: string | null): string | null {
    const fromHref = href?.startsWith('tel:')
        ? href.replace(/^tel:/i, '').split('?')[0].trim()
        : '';
    const candidates = [fromHref, text || ''];
    for (const raw of candidates) {
        const cleaned = raw.replace(/[^\d+().\-\s]/g, ' ').trim();
        if (!cleaned || /call now|contact|website|view/i.test(cleaned)) continue;
        const digits = cleaned.replace(/\D/g, '');
        const d = digits.length === 11 && digits.startsWith('1') ? digits.slice(1) : digits;
        if (d.length === 10) {
            return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
        }
        if (d.length >= 10) return cleaned;
    }
    const m = (text || '').match(/(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}/);
    return m ? m[0].trim() : null;
}
