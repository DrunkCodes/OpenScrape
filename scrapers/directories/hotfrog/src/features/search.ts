/**
 * Directory search feature. Pages are fetched, parsed, then pushed in small
 * enriched chunks so the dataset grows live and RAM stays bounded.
 */
import type { DatasetRecord, NormalizedInput, RunLogger } from '../types.js';
import { LogMessages } from '../utils/actorLog.js';
import type { HotfrogClient } from '../utils/hotfrogClient.js';
import { mapWithConcurrency } from '../utils/concurrency.js';
import { mergeRecord, parseProfilePage, parseSearchPage } from '../utils/parse.js';
import { RunState } from '../utils/runState.js';
import { domainForCountry, searchUrl } from '../utils/slugs.js';

/** Enrich + push a page-sized chunk so results stream out while the run continues. */
const STREAM_CHUNK = 5;

export interface FeatureContext {
    pushData: (record: DatasetRecord) => Promise<boolean>;
    log: RunLogger;
    webhook: { url: string; format: 'json' | 'slack' };
    state: { canContinue: () => boolean };
}

export async function runSearchFeature(input: NormalizedInput, client: HotfrogClient, ctx: FeatureContext): Promise<void> {
    const state = new RunState(input.maxItems);
    const maxPages = Math.max(1, Math.min(input.maxPagesPerTask, 50));
    const enrich = input.enableLeadDetails;
    const concurrency = Math.max(1, Math.min(input.concurrency, 8));
    const domain = domainForCountry(input.country);

    for (const task of input.searchTasks) {
        if (!ctx.state.canContinue() || !state.canContinue()) break;

        ctx.log.info(LogMessages.searchStart(task.taskIndex + 1, task.keyword, task.location, task.maxResults, maxPages));

        const seenKeys = new Set<string>();
        let pending: DatasetRecord[] = [];
        let accepted = 0;

        const takeRecords = (recs: DatasetRecord[]): number => {
            let fresh = 0;
            for (const r of recs) {
                if (accepted >= task.maxResults) break;
                const key = r.businessId || r.profileUrl;
                if (seenKeys.has(key)) continue;
                seenKeys.add(key);
                r.searchTaskIndex = task.taskIndex;
                r.searchTaskLabel = task.label;
                r.position = accepted + 1;
                pending.push(r);
                accepted += 1;
                fresh += 1;
            }
            return fresh;
        };

        /** Enrich (full profile when enabled) then push the chunk. */
        const flush = async (chunk: DatasetRecord[]): Promise<boolean> => {
            if (!chunk.length) return ctx.state.canContinue() && state.canContinue();
            let toPush = chunk;
            if (enrich) {
                toPush = await mapWithConcurrency(toPush, concurrency, async (rec) => {
                    if (!ctx.state.canContinue() || !state.canContinue()) return rec;
                    try {
                        const { body, status } = await client.fetchHtml(rec.profileUrl);
                        if (status === 200 && body.length > 5000) {
                            return mergeRecord(rec, parseProfilePage(body, rec, domain)) as DatasetRecord;
                        }
                    } catch {
                        // Lead details are best-effort — the record is still exported.
                    }
                    return { ...rec, detailsFetched: false };
                });
            }
            for (const rec of toPush) {
                if (!ctx.state.canContinue() || !state.canContinue()) return false;
                const slot = state.claimSlot(rec.businessId || rec.profileUrl);
                if (slot === 'stop') return false;
                if (slot === 'dup') continue;
                await ctx.pushData(rec);
            }
            return ctx.state.canContinue() && state.canContinue();
        };

        for (let page = 1; page <= maxPages; page++) {
            if (!ctx.state.canContinue() || !state.canContinue() || accepted >= task.maxResults) break;
            const url = searchUrl(input.country, task.location, task.keyword, page);
            if (!url) {
                ctx.log.warning(LogMessages.searchNoLocation(task.location));
                break;
            }
            try {
                const { body, status } = await client.fetchHtml(url);
                if (status === 404) {
                    ctx.log.warning(LogMessages.searchNoSection(task.keyword, task.location, page));
                    break;
                }
                const recs = parseSearchPage(
                    body,
                    { keyword: task.keyword, location: task.location, country: input.country },
                    domain,
                ).map((r, i) => ({ ...r, position: accepted + i + 1 }) as DatasetRecord);
                const fresh = takeRecords(recs);
                ctx.log.info(LogMessages.searchPage(page, recs.length, fresh, accepted));
                while (pending.length >= STREAM_CHUNK) {
                    const chunk = pending.splice(0, STREAM_CHUNK);
                    if (!(await flush(chunk))) {
                        pending = [];
                        break;
                    }
                }
                if (fresh === 0 && page > 1) break;
                if (recs.length === 0) break;
            } catch {
                ctx.log.warning(LogMessages.searchRateLimited);
                break;
            }
        }

        if (pending.length) await flush(pending);
        if (accepted === 0) ctx.log.warning(LogMessages.searchNoResults(task.keyword, task.location));
    }
}
