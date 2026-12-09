/**
 * Search feature — PagesJaunes directory search with paginated results,
 * card-level details, and in-place lead enrichment. Every discovered business
 * is pushed (enrich in place, never filter), streaming to the dataset.
 */
import type { BusinessRecord, NormalizedInput, RunContext } from '../types.js';
import type { FetchLane, PagesJaunesClient } from '../utils/pagesjaunesClient.js';
import { RunState } from '../utils/runState.js';
import { LogMessages } from '../utils/actorLog.js';
import { parseListingItems, parseListingCardExtras, parseListingTotal, parseListingMaxPage, parseProfilePage } from '../utils/parse.js';
import { listingPageUrl, profileUrlFor } from '../utils/pagesjaunesClient.js';
import { jitterPause, mapWithConcurrency } from '../utils/concurrency.js';

/** Absolute safety ceiling on pages per task, independent of user input. */
const HARD_PAGE_CAP = 50;

/**
 * Next-page path from the results page. The site hands the following page's
 * full path in an encoded link envelope; decode it so deeper pages ride the
 * exact same listing context the first page used.
 */
function extractNextPagePath(html: string): string | null {
    const m = html.match(/id="pagination-next"[^>]*data-pjlb='([^']+)'/i) ??
        html.match(/data-pjlb='([^']+)'[^>]*id="pagination-next"/i);
    if (m) {
        try {
            const obj = JSON.parse(m[1]) as { url?: string };
            if (obj.url && !obj.url.startsWith('http')) {
                const decoded = Buffer.from(obj.url, 'base64').toString('utf-8');
                if (decoded.startsWith('/')) return decoded.split('#')[0];
            }
        } catch {
            /* ignore */
        }
    }
    return null;
}

/** Hands each enrichment worker its own lane, waiting for it only on first use. */
type LaneProvider = (workerIndex: number) => Promise<FetchLane | null>;

export async function runSearchFeature(
    input: NormalizedInput,
    client: PagesJaunesClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
): Promise<void> {
    const enrich = input.enableLeadDetails;
    // Bounded parallelism for detail lookups — the user-facing concurrency
    // input (1–8) sizes each enrichment chunk. Every worker holds its own
    // fetch lane (own session + cookies) so parallel lookups never collide.
    const enrichConcurrency = Math.max(1, Math.min(input.concurrency, 8));

    // Workers are prepared in the background: results start flowing right
    // away, and each worker waits for its own lane only once it has a business
    // to enrich — never before the first page.
    const lanePromises: Array<Promise<FetchLane | null>> = [];
    if (enrich) {
        for (let i = 0; i < enrichConcurrency; i += 1) {
            lanePromises.push(client.acquireLane(i).catch(() => null));
        }
        ctx.log.info(LogMessages.lanesWarming(enrichConcurrency));
    }

    let readyLogged = false;
    const laneFor: LaneProvider = async (workerIndex) => {
        if (!lanePromises.length) return null;
        const lane = await lanePromises[workerIndex % lanePromises.length];
        if (lane && !readyLogged) {
            readyLogged = true;
            ctx.log.info(LogMessages.lanesReady(lanePromises.length));
        }
        return lane;
    };

    try {
        await runSearchTasks(input, client, ctx, state, maxItems, enrich, enrichConcurrency, laneFor);
    } finally {
        for (const promise of lanePromises) {
            const lane = await promise.catch(() => null);
            if (!lane) continue;
            try {
                client.releaseLane(lane);
            } catch {
                /* ignore */
            }
        }
    }
}

async function runSearchTasks(
    input: NormalizedInput,
    client: PagesJaunesClient,
    ctx: RunContext,
    state: RunState,
    maxItems: number,
    enrich: boolean,
    enrichConcurrency: number,
    laneFor: LaneProvider,
): Promise<void> {
    for (const task of input.searchTasks) {
        if (!(await state.canContinue(maxItems))) return;
        if (task.taskIndex > 0) await jitterPause();

        ctx.log.info(LogMessages.searchStart(task.activity, task.location, task.maxResults));

        const { listingPath, firstPageHtml } = await client.resolveSearch(task.activity, task.location);
        if (!listingPath && !firstPageHtml) {
            ctx.log.warning(LogMessages.searchUnresolved(task.location));
            continue;
        }

        // When the search hop returns the results page itself, deeper pages
        // come from the page's own next-page envelope (no canonical marker).

        let collected = 0;
        let page = 1;
        let siteMaxPage: number | null = null;
        // The exact path of the page being fetched. Updated from each page's
        // own next-page envelope so every page rides its intended context.
        let currentPath: string | null = firstPageHtml ? null : listingPath;

        // Page until this task's businesses are collected or the site's last
        // page is reached — whichever comes first.
        while (
            collected < task.maxResults &&
            (siteMaxPage == null || page <= siteMaxPage) &&
            (await state.canContinue(maxItems))
        ) {
            // Page 1 may already be in hand from the search hop itself.
            const res =
                page === 1 && firstPageHtml
                    ? { ok: true, status: 200, body: firstPageHtml, finalUrl: '' }
                    : currentPath
                      ? await client.fetchHtml(listingPageUrl(currentPath, page))
                      : null;
            if (!res || !res.ok || !res.body) {
                ctx.log.warning(LogMessages.searchNoMore(page));
                break;
            }

            const items = parseListingItems(res.body);
            if (!items.length) {
                if (page === 1) ctx.log.warning(LogMessages.searchNoData(task.activity, task.location));
                else ctx.log.warning(LogMessages.searchNoMore(page));
                break;
            }

            const extras = parseListingCardExtras(res.body);
            const total = parseListingTotal(res.body);

            // Build the base rows for this page (dedupe + cap applied first).
            const pending: Array<{ record: BusinessRecord; dedupeKey: string }> = [];
            for (const item of items) {
                if (collected >= task.maxResults) break;
                if (!(await state.canContinue(maxItems))) break;

                const dedupeKey = `pro:${item.proId ?? item.profileUrl ?? collected}`;
                // Skip everything — including enrichment — for businesses
                // already exported by an earlier page or task.
                if (await state.isDuplicate(dedupeKey)) continue;
                collected += 1;

                const extra = extras.get(item.proId ?? '') ?? null;
                const record: BusinessRecord = {
                    featureType: 'search',
                    scrapedAt: new Date().toISOString(),
                    name: item.name,
                    proId: item.proId,
                    profileUrl: item.proId ? profileUrlFor(item.proId) : item.profileUrl,
                    street: item.street,
                    city: item.city,
                    zipCode: item.zipCode,
                    location: [item.street, item.zipCode, item.city].filter(Boolean).join(', ') || null,
                    imageUrl: item.imageUrl,
                    rating: extra?.rating ?? null,
                    ratingSource: extra?.ratingSource ?? null,
                    reviewCount: extra?.reviewCount ?? null,
                    website: extra?.website ?? null,
                    hasWebsite: Boolean(extra?.website),
                    searchActivity: task.activity,
                    searchLocation: task.location,
                    searchTaskIndex: task.taskIndex,
                    searchTaskLabel: task.label,
                    position: collected,
                    leadDetails: false,
                    phone: null,
                    categories: [],
                    openingHours: [],
                    paymentAccepted: [],
                    geo: null,
                    description: extra?.description ?? null,
                    siret: null,
                    siren: null,
                    legalForm: null,
                    workforce: null,
                    emails: [],
                    socials: {},
                    detailsFetched: false,
                };
                pending.push({ record, dedupeKey });
            }

            // Enrich the page's rows with bounded parallelism: profile details
            // first, then the business's own website for emails. Every row is
            // exported — enrichment only ever adds. Each worker rides its own
            // lane (own session) — falling back to the main path only if no
            // lane could be created.
            if (enrich && pending.length) {
                for (let i = 0; i < pending.length; i += enrichConcurrency) {
                    if (!(await state.canContinue(maxItems))) break;
                    const chunk = pending.slice(i, i + enrichConcurrency);
                    await mapWithConcurrency(chunk, enrichConcurrency, async ({ record }, workerIndex) => {
                        if (!record.proId) return;
                        const lane = await laneFor(workerIndex);
                        try {
                            const profileRes = lane
                                ? await lane.fetchHtml(profileUrlFor(record.proId))
                                : await client.fetchHtml(profileUrlFor(record.proId));
                            if (profileRes.ok && profileRes.body) {
                                const profile = parseProfilePage(profileRes.body, profileUrlFor(record.proId));
                                record.phone = profile.phone;
                                record.rating = profile.rating ?? record.rating;
                                record.ratingSource = profile.rating != null ? 'pagesjaunes' : record.ratingSource;
                                record.reviewCount = profile.reviewCount ?? record.reviewCount;
                                record.categories = profile.categories;
                                record.openingHours = profile.openingHours;
                                record.paymentAccepted = profile.paymentAccepted ?? [];
                                record.geo = profile.geo;
                                record.description = profile.description ?? record.description;
                                record.website = profile.website ?? record.website;
                                record.siret = profile.siret;
                                record.siren = profile.siren;
                                record.legalForm = profile.legalForm;
                                record.workforce = profile.workforce;
                                record.emails = [...profile.emails];
                                record.socials = { ...profile.socials };
                                record.street = profile.street ?? record.street;
                                record.city = profile.city ?? record.city;
                                record.zipCode = profile.zipCode ?? record.zipCode;
                                record.location =
                                    [record.street, record.zipCode, record.city].filter(Boolean).join(', ') || record.location;
                                record.imageUrl = profile.imageUrl ?? record.imageUrl;
                                record.leadDetails = true;

                                // Website email discovery: the business's own
                                // site is the best source of real mailboxes.
                                if (record.website) {
                                    try {
                                        const site = lane
                                            ? await lane.fetchWebsiteContacts(record.website)
                                            : await client.fetchWebsiteContacts(record.website);
                                        if (site.emails.length) record.emails = [...new Set([...record.emails, ...site.emails])].slice(0, 5);
                                        if (site.phones.length && !record.phone) record.phone = site.phones[0];
                                        for (const [k, v] of Object.entries(site.socials)) {
                                            if (v && !record.socials[k]) record.socials[k] = v;
                                        }
                                    } catch {
                                        // The site is best-effort — keep what we have.
                                    }
                                }

                                record.hasWebsite = Boolean(record.website);
                                record.detailsFetched = true;
                            } else {
                                // Details unavailable right now — the listing card
                                // still exports, with a note for transparency.
                                ctx.log.warning(LogMessages.leadFailed(record.proId));
                            }
                        } catch {
                            ctx.log.warning(LogMessages.leadFailed(record.proId));
                        }
                    });
                    await jitterPause(120, 350);
                }
            }

            // Push the page's rows in order.
            for (const { record, dedupeKey } of pending) {
                if (!(await state.canContinue(maxItems))) return;
                const ok = await ctx.pushData(record, dedupeKey);
                if (!ok) return;
            }

            ctx.log.info(LogMessages.searchPage(page, items.length));
            if (total != null && collected >= total) break;
            // Learn the site's last page from the pagination block.
            const maxPageSeen = parseListingMaxPage(res.body);
            if (maxPageSeen != null) siteMaxPage = Math.min(maxPageSeen, HARD_PAGE_CAP);
            // Each page carries its successor's exact path in an encoded
            // envelope — always prefer it over a synthesized page number.
            const next = extractNextPagePath(res.body);
            currentPath = next ?? currentPath;
            if (!currentPath) break;
            page += 1;
            await jitterPause();
        }

        ctx.log.info(LogMessages.searchDone(collected));
    }
}
