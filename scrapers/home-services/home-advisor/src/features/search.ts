/**
 * Directory search feature — ported from the proven LeadzKit HomeAdvisor/Angi
 * scraper. Pages are fetched, parsed, then pushed in small enriched chunks so
 * the dataset grows live and RAM stays bounded on large runs.
 */
import type { DatasetRecord, NormalizedInput, RunLogger } from '../types.js';
import type { HaClient } from '../utils/haClient.js';
import { RunState } from '../utils/runState.js';
import { cityDirectoryUrl, listUrl } from '../utils/slugs.js';
import { mergePro, mergeWebsiteDiscovery, parseCityDirectory, parseDirectoryListing, parseProfilePage } from '../utils/parse.js';
import { discoverWebsiteAndContacts } from '../utils/websiteDiscovery.js';
import { mapWithConcurrency } from '../utils/concurrency.js';

/** Enrich + push a page-sized chunk so results stream out while the run continues. */
const STREAM_CHUNK = 5;

export interface FeatureContext {
    pushData: (record: DatasetRecord) => Promise<boolean>;
    log: RunLogger;
    webhook: { url: string; format: 'json' | 'slack' };
    state: { canContinue: () => boolean };
}

export async function runSearchFeature(
    input: NormalizedInput,
    client: HaClient,
    ctx: FeatureContext,
): Promise<void> {
    const state = new RunState(input.maxItems);
    const maxPages = Math.max(1, Math.min(input.maxPagesPerTask, 50));
    const enrich = input.enableLeadDetails;
    const concurrency = Math.max(1, Math.min(input.concurrency, 8));

    for (const task of input.searchTasks) {
        if (!ctx.state.canContinue() || !state.canContinue()) break;

        const category = task.category || 'roofing';
        const location = task.location;
        const meta = { category, location };

        ctx.log.info(
            `Task ${task.taskIndex + 1}: "${category}" in "${location}" (max ${task.maxResults}, up to ${maxPages} pages)`,
        );

        const seenIds = new Set<string>();
        let pending: DatasetRecord[] = [];
        let accepted = 0;

        const takePros = (pros: DatasetRecord[]): number => {
            let neu = 0;
            for (const p of pros) {
                if (accepted >= task.maxResults) break;
                const key = p.proId || p.profileUrl;
                if (seenIds.has(key)) continue;
                seenIds.add(key);
                pending.push(p);
                accepted += 1;
                neu += 1;
            }
            return neu;
        };

        /** Enrich (profile + website when enabled) then push the chunk. */
        const flush = async (chunk: DatasetRecord[]): Promise<boolean> => {
            if (!chunk.length) return ctx.state.canContinue() && state.canContinue();
            let toPush: DatasetRecord[] = chunk;

            if (enrich) {
                toPush = await mapWithConcurrency(toPush, concurrency, async (rec) => {
                    if (!ctx.state.canContinue() || !state.canContinue()) return rec;
                    try {
                        const { body, status } = await client.fetchHtml(rec.profileUrl);
                        if (status === 200 && body.length > 5000) {
                            return mergePro(rec, parseProfilePage(body, rec)) as DatasetRecord;
                        }
                    } catch {
                        // Lead details are best-effort — the record is still exported.
                    }
                    return rec;
                });

                // Website + contacts discovery for records still missing them.
                const needWebsite = toPush.filter((r) => !r.website);
                if (needWebsite.length) {
                    await mapWithConcurrency(needWebsite, concurrency, async (rec) => {
                        if (!ctx.state.canContinue() || !state.canContinue()) return;
                        try {
                            const found = await discoverWebsiteAndContacts(client, {
                                name: rec.name,
                                city: rec.city || rec.location?.split(',')[0]?.trim(),
                                state: rec.state,
                                category: rec.category || rec.searchCategory,
                                phoneHint: rec.phone,
                                websiteHint: rec.website,
                            });
                            if (found.website || found.emails.length || found.phones.length) {
                                const idx = toPush.indexOf(rec);
                                if (idx >= 0) toPush[idx] = mergeWebsiteDiscovery(rec, found) as DatasetRecord;
                            }
                        } catch {
                            // Best-effort — the record is still exported.
                        }
                    });
                }
            }

            for (const rec of toPush) {
                if (!ctx.state.canContinue() || !state.canContinue()) return false;
                const dedupe = rec.proId || rec.profileUrl;
                const slot = state.claimSlot(dedupe);
                if (slot === 'stop') return false;
                if (slot === 'dup') continue;
                await ctx.pushData(rec);
            }
            return ctx.state.canContinue() && state.canContinue();
        };

        // Primary: category × city listing pages
        for (let page = 1; page <= maxPages; page++) {
            if (!ctx.state.canContinue() || !state.canContinue() || accepted >= task.maxResults) break;
            const url = listUrl(category, location, page);
            if (!url) {
                ctx.log.warning(
                    `Could not resolve "${location}" — include city and state (e.g. "Austin, TX").`,
                );
                break;
            }

            try {
                const { body, status } = await client.fetchHtml(url);
                if (status === 404) {
                    ctx.log.warning(`No directory section for ${category} in ${location} (depth ${page}).`);
                    break;
                }
                const pros = parseDirectoryListing(body, meta);
                const newOnPage = takePros(pros);
                ctx.log.info(`Depth ${page}: ${pros.length} found, ${newOnPage} new (${accepted} queued)`);
                while (pending.length >= STREAM_CHUNK) {
                    const chunk = pending.splice(0, STREAM_CHUNK);
                    if (!(await flush(chunk))) {
                        pending = [];
                        break;
                    }
                }
                if (newOnPage === 0 && page > 1) break;
            } catch {
                ctx.log.warning('Part of this task could not be completed — the data source is rate-limiting it.');
                break;
            }
        }

        // Supplement: general city directory when the category pages were thin
        if (accepted < Math.min(10, task.maxResults) && ctx.state.canContinue() && state.canContinue()) {
            const haUrl = cityDirectoryUrl(location);
            if (haUrl) {
                try {
                    ctx.log.info('Supplementing with the general directory for this city…');
                    const { body, status } = await client.fetchHtml(haUrl);
                    if (status === 200) {
                        const pros = parseCityDirectory(body, meta);
                        takePros(pros);
                    }
                } catch {
                    ctx.log.warning('The general directory is unavailable right now.');
                }
            }
        }

        if (pending.length) await flush(pending);

        if (accepted === 0) {
            ctx.log.warning(`No businesses found for ${category} in ${location}.`);
        }
    }
}
