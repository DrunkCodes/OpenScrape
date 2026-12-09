/**
 * Runner — orchestrates search, provider details, and lead-details enrichment.
 * Ported from the proven LeadzKit Healthgrades runner + features/search.ts,
 * with the Google Maps actor's speed pattern: parallel per-item enrichment
 * with pushes inside the workers (results stream out as each item finishes).
 *
 * Results are pushed to the dataset as soon as they are ready, so RAM stays
 * light during long scrapes and output grows live.
 */
import type {
    DatasetRecord,
    NormalizedInput,
    ProviderRecord,
    RunContext,
    SearchTaskInput,
} from './types.js';
import type { HealthgradesClient } from './utils/client.js';
import { buildSearchUrl, profileUrlFromSlug } from './utils/client.js';
import { parseProviderDetail, parseSearchResults, slugNameFromUrl, uniquePhones } from './utils/parsers.js';
import { enrichProvidersWithLeadDetails, type GetProxyUrl } from './utils/siteEnrich.js';
import { mapWithConcurrency } from './utils/concurrency.js';
import { safeFailureMessage } from './utils/errorHygiene.js';
import { SpendingLimitReachedError } from './utils/spendingLimitGuard.js';

/** Parallel lead-details enrichments per batch — network-bound tasks with
 *  small payloads, safe well beyond the default memory at 6 workers. */
const LEAD_ENRICH_CONCURRENCY = 6;

/** Parallel provider-detail fetches for URL-based runs. */
const DETAILS_CONCURRENCY = 4;

/** Progress is logged at least this often during lead details, so a long phase
 *  is never silent. */
const LEAD_PROGRESS_EVERY = 5;

/** Whole-run budget for the lead-details phase (owner-tunable). After it is
 *  spent, the remaining providers are exported with whatever details they
 *  already have — output stays complete and the run length stays predictable. */
function leadDetailsBudgetMs(): number {
    const raw = Number(process.env.LEAD_DETAILS_BUDGET_SECONDS);
    if (Number.isFinite(raw) && raw > 0) return Math.min(raw, 86_400) * 1000;
    return 900_000;
}

export function getEnabledFeatures(input: NormalizedInput): string[] {
    const features: string[] = [];
    if (input.enableSearch) features.push('search');
    if (input.enableProviderDetails) features.push('provider_details');
    if (input.enableLeadDetails) features.push('lead_details');
    return features;
}

export function validateInput(input: NormalizedInput): void {
    const enabled = getEnabledFeatures(input);
    if (!enabled.length) {
        throw new Error('No features enabled. Enable at least one feature checkbox.');
    }
    if (input.enableSearch && !input.searchTasks.length) {
        throw new Error('Search is enabled but no search tasks are defined. Add at least one specialty + location pair.');
    }
    if (input.enableProviderDetails && !input.providerUrls.length) {
        throw new Error('Provider Details is enabled but providerUrls is empty.');
    }
}

export interface RunActorOptions {
    getProxyUrl?: GetProxyUrl;
    onProgress?: (pushed: number) => void;
}

export interface RunActorResult {
    totalPushed: number;
    stoppedReason: 'completed' | 'max_items';
}

export async function runActor(
    input: NormalizedInput,
    client: HealthgradesClient,
    ctx: RunContext,
    options: RunActorOptions = {},
): Promise<RunActorResult> {
    let totalPushed = 0;
    let stopped: 'completed' | 'max_items' = 'completed';
    let spendingLimitReached = false;
    // Started lazily on the first enrichment, so a long search phase does not
    // eat the lead-details budget.
    let leadDetailsDeadline = 0;
    let leadDetailsBudgetLogged = false;

    const canPush = () => totalPushed < input.maxItems && !spendingLimitReached;

    const pushOne = async (record: DatasetRecord): Promise<boolean> => {
        if (!canPush()) return false;
        const ok = await ctx.pushData(record);
        if (ok === false) {
            // The user's spending limit for this run is exhausted — stop
            // collecting to avoid unpaid work.
            spendingLimitReached = true;
            ctx.log.info('User spending limit reached — stopping further collection to avoid unpaid work.');
            return false;
        }
        totalPushed += 1;
        options.onProgress?.(totalPushed);
        return true;
    };

    /** Enrich + push one provider (runs inside a concurrency worker). */
    const enrichAndPushOne = async (provider: ProviderRecord): Promise<boolean> => {
        if (!canPush()) return false;

        let ready = provider;
        if (input.enableLeadDetails) {
            if (leadDetailsDeadline === 0) leadDetailsDeadline = Date.now() + leadDetailsBudgetMs();
            if (Date.now() >= leadDetailsDeadline) {
                // Long runs stay predictable: once the phase budget is spent,
                // every remaining provider is still exported, just without the
                // extra details.
                if (!leadDetailsBudgetLogged) {
                    leadDetailsBudgetLogged = true;
                    ctx.log.warning(
                        'Lead-details time budget reached — remaining providers are exported with the details already collected.',
                    );
                }
            } else {
                try {
                    const [enriched] = await enrichProvidersWithLeadDetails([ready], {
                        getProxyUrl: options.getProxyUrl,
                        concurrency: 1,
                    });
                    ready = enriched ?? ready;
                } catch (error) {
                    ctx.log.warning(
                        `Contact lookup hit a network problem — keeping the directory row. (${safeFailureMessage(error)})`,
                    );
                }
            }
        }

        const phones = uniquePhones(
            ready.phone,
            (ready.locations || []).map((l) => l.phone),
            3,
        );
        if (phones[0]) ready.phone = phones[0];
        if (phones.length) ready.phones = phones;

        return pushOne(ready);
    };

    // ── Keyword + location search ──
    const runSearch = async (): Promise<void> => {
        const seenGlobal = new Set<string>();
        let taskIndex = 0;

        for (const task of input.searchTasks) {
            if (!canPush()) {
                stopped = 'max_items';
                break;
            }
            const locationLabel = task.location || 'all locations';
            const taskCap = Math.min(
                task.maxResults ?? input.maxResultsPerQuery,
                input.maxItems,
            );
            ctx.log.info(`Searching: "${task.query}" in "${locationLabel}"`);

            const batch: ProviderRecord[] = [];
            let accepted = 0;
            let page = 1;
            const maxPages = 10;

            while (page <= maxPages && accepted < taskCap && canPush()) {
                const url = buildSearchUrl(task.query, task.location, page);
                try {
                    const html = await client.fetchPage(url);
                    const results = parseSearchResults(html, task.query, task.location);
                    let neu = 0;

                    const addListing = (provider: ProviderRecord) => {
                        if (accepted >= taskCap || totalPushed + batch.length >= input.maxItems) return;
                        if (!provider.providerUrl || seenGlobal.has(provider.providerUrl)) return;
                        seenGlobal.add(provider.providerUrl);
                        if (!provider.location && task.location) provider.location = task.location;
                        if (!provider.specialty && task.query) provider.specialty = task.query;
                        provider.searchTaskIndex = taskIndex;
                        provider.searchTaskLabel = `${task.query} | ${locationLabel}`;
                        batch.push(provider);
                        accepted += 1;
                        neu += 1;
                    };

                    for (const p of results.providers) addListing(p);

                    for (const profileUrl of results.providerUrls) {
                        if (accepted >= taskCap || totalPushed + batch.length >= input.maxItems) break;
                        if (seenGlobal.has(profileUrl)) continue;
                        const { nameSlug, name } = slugNameFromUrl(profileUrl);
                        addListing(fallbackRecord(profileUrl, name, nameSlug, task, taskIndex, locationLabel));
                    }

                    ctx.log.info(`Found ${neu} new provider(s) on result set ${page}.`);

                    // Parallel enrichment + streaming push (Google Maps pattern):
                    // each worker enriches one provider and pushes it immediately.
                    if (batch.length) {
                        const flushBatch = batch.splice(0, batch.length);
                        ctx.log.info(
                            input.enableLeadDetails
                                ? `Processing ${flushBatch.length} provider(s) with lead details…`
                                : `Exporting ${flushBatch.length} provider(s)…`,
                        );
                        let finished = 0;
                        const pushed = await mapWithConcurrency(
                            flushBatch,
                            LEAD_ENRICH_CONCURRENCY,
                            async (provider) => {
                                const result = await enrichAndPushOne(provider);
                                finished += 1;
                                if (finished % LEAD_PROGRESS_EVERY === 0 || finished === flushBatch.length) {
                                    ctx.log.info(
                                        input.enableLeadDetails
                                            ? `Lead details: ${finished}/${flushBatch.length} provider(s) done.`
                                            : `Exported: ${finished}/${flushBatch.length} provider(s).`,
                                    );
                                }
                                return result;
                            },
                        );
                        if (pushed.some((p) => p === false) && spendingLimitReached) {
                            stopped = 'max_items';
                            return;
                        }
                    }

                    if (results.providers.length === 0 && results.providerUrls.length === 0) break;
                    if (neu === 0 && page > 1) break;
                    if (results.totalPages && page >= results.totalPages) break;
                    page += 1;
                } catch (error) {
                    ctx.log.warning(`One result set could not be collected: ${safeFailureMessage(error)}`);
                    break;
                }
            }

            ctx.log.info(`Task "${task.query}": ${accepted} provider(s) matched, ${totalPushed} exported so far.`);
            taskIndex += 1;
        }
    };

    // ── Provider details for explicitly provided URLs ──
    const runProviderUrls = async (): Promise<void> => {
        await mapWithConcurrency(input.providerUrls, DETAILS_CONCURRENCY, async (url) => {
            if (!canPush()) return;
            try {
                const html = await client.fetchPage(url);
                const detail = parseProviderDetail(html, url);
                await enrichAndPushOne(detail);
            } catch (error) {
                ctx.log.warning(`Provider details unavailable for one entry: ${safeFailureMessage(error)}`);
            }
        });
    };

    try {
        if (input.enableSearch) await runSearch();
        if (input.enableProviderDetails && canPush()) {
            await runProviderUrls();
        }
    } catch (error) {
        if (error instanceof SpendingLimitReachedError) {
            spendingLimitReached = true;
            ctx.log.info('User spending limit reached — run finished gracefully.');
        } else {
            throw error;
        }
    }

    if (totalPushed >= input.maxItems) stopped = 'max_items';
    return { totalPushed, stoppedReason: stopped };
}

function fallbackRecord(
    profileUrl: string,
    name: string,
    nameSlug: string,
    task: SearchTaskInput,
    taskIndex: number,
    locationLabel: string,
): ProviderRecord {
    return {
        featureType: 'search',
        providerId: nameSlug || null,
        providerUrl: profileUrl.startsWith('http') ? profileUrl : profileUrlFromSlug(nameSlug),
        name: name || nameSlug,
        nameSlug: nameSlug || null,
        prefix: null,
        suffix: null,
        specialty: task.query || null,
        subspecialties: [],
        gender: null,
        npiNumber: null,
        yearsExperience: null,
        languages: [],
        boardCertifications: [],
        hospitalAffiliations: [],
        insurancePlans: [],
        conditionsTreated: [],
        proceduresPerformed: [],
        telehealthAvailable: null,
        acceptingNewPatients: null,
        awards: [],
        overallRating: null,
        reviewCount: null,
        location: task.location || null,
        locations: [],
        phone: null,
        phones: [],
        fax: null,
        website: null,
        email: null,
        emails: [],
        socials: [],
        linkedinUrl: null,
        facebookUrl: null,
        instagramUrl: null,
        twitterUrl: null,
        leadDetailsComplete: null,
        searchQuery: task.query,
        searchLocation: task.location ?? null,
        searchTaskIndex: taskIndex,
        searchTaskLabel: `${task.query} | ${locationLabel}`,
        position: null,
        scrapedAt: new Date().toISOString(),
    };
}
