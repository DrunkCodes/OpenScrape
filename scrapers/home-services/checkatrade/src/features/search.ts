/**
 * Trade & area search.
 *
 * Results are collected page by page and pushed in small enriched chunks, so the
 * dataset grows live and memory stays bounded on large runs. Profile details
 * enrich the same row — they never filter a business out.
 */
import type { DatasetRecord, NormalizedInput, RunLogger, TradeRecord } from '../types.js';
import type { CheckatradeClient } from '../utils/checkatradeClient.js';
import { RunState } from '../utils/runState.js';
import { searchUrl } from '../utils/slugs.js';
import { mergeTrade, parseDirectoryListing, parseProfilePage } from '../utils/parse.js';
import { applyContactDiscovery } from '../utils/mapping.js';
import { discoverWebsiteAndContacts } from '../utils/websiteDiscovery.js';
import { mapWithConcurrency } from '../utils/concurrency.js';

/** Stream results out while the run continues. */
const STREAM_CHUNK = 5;

export interface FeatureContext {
    pushData: (record: DatasetRecord) => Promise<boolean>;
    log: RunLogger;
    webhook: { url: string; format: 'json' | 'slack' };
    state: { canContinue: () => boolean };
}

/** Enrich one row in place: profile details first, then optional contact discovery. */
async function enrichRecord(
    record: TradeRecord,
    input: NormalizedInput,
    client: CheckatradeClient,
    ctx: FeatureContext,
    state: RunState,
): Promise<TradeRecord> {
    let out = record;

    if (input.enableProfileDetails) {
        try {
            const { body, status } = await client.fetchHtml(out.profileUrl);
            if (status === 200 && body.length > 5_000) {
                out = mergeTrade(out, parseProfilePage(body, out, { maxReviews: input.maxReviewsPerProfile }));
            }
        } catch {
            // Profile details are best-effort — the row is still exported.
        }
    }

    if (input.enableContactDiscovery && ctx.state.canContinue() && state.canContinue()) {
        try {
            const found = await discoverWebsiteAndContacts(client, {
                name: out.name,
                town: out.town || out.location,
                category: out.primaryCategory || out.searchTrade,
                phoneHint: out.phone,
                websiteHint: out.website,
            });
            if (found.website || found.emails.length || found.phones.length) {
                out = applyContactDiscovery(out, found, record.phone);
            }
        } catch {
            // Contact discovery is best-effort — the row is still exported.
        }
    }

    return out;
}

export async function runSearchFeature(
    input: NormalizedInput,
    client: CheckatradeClient,
    ctx: FeatureContext,
): Promise<void> {
    const state = new RunState(input.maxItems);
    const maxPages = Math.max(1, Math.min(input.maxPagesPerTask, 50));
    const concurrency = Math.max(1, Math.min(input.concurrency, 8));

    for (const task of input.searchTasks) {
        if (!ctx.state.canContinue() || !state.canContinue()) break;

        const meta = {
            trade: task.trade,
            location: task.location,
            taskIndex: task.taskIndex,
            taskLabel: task.label,
        };

        ctx.log.info(
            `Task ${task.taskIndex + 1}: "${task.trade}" in "${task.location}" (max ${task.maxResults}, up to ${maxPages} result pages)`,
        );

        const seen = new Set<string>();
        let pending: TradeRecord[] = [];
        let accepted = 0;

        const flush = async (chunk: TradeRecord[]): Promise<boolean> => {
            if (!chunk.length) return ctx.state.canContinue() && state.canContinue();

            const enriched = await mapWithConcurrency(chunk, concurrency, async (record) => {
                if (!ctx.state.canContinue() || !state.canContinue()) return record;
                return enrichRecord(record, input, client, ctx, state);
            });

            for (const record of enriched) {
                if (!ctx.state.canContinue() || !state.canContinue()) return false;
                const slot = state.claimSlot(record.memberId || record.profileUrl);
                if (slot === 'stop') return false;
                if (slot === 'dup') continue;
                await ctx.pushData(record as DatasetRecord);
            }
            return ctx.state.canContinue() && state.canContinue();
        };

        for (let page = 1; page <= maxPages; page += 1) {
            if (!ctx.state.canContinue() || !state.canContinue() || accepted >= task.maxResults) break;

            const url = searchUrl(task.tradeSlug, task.locationSlug, page);
            try {
                const { body, status } = await client.fetchHtml(url);
                if (status === 404) {
                    ctx.log.warning(`No results exist for "${task.trade}" in "${task.location}".`);
                    break;
                }

                const found = parseDirectoryListing(body, meta);
                let added = 0;
                for (const record of found) {
                    if (accepted >= task.maxResults) break;
                    const key = record.memberId || record.profileUrl;
                    if (seen.has(key)) continue;
                    seen.add(key);
                    pending.push(record);
                    accepted += 1;
                    added += 1;
                }

                ctx.log.info(`Result page ${page}: ${found.length} found, ${added} new (${accepted} queued)`);

                while (pending.length >= STREAM_CHUNK) {
                    const batch = pending.splice(0, STREAM_CHUNK);
                    if (!(await flush(batch))) {
                        pending = [];
                        break;
                    }
                }

                if (added === 0) break;
            } catch {
                ctx.log.warning('Part of this task could not be completed — the data source is busy right now.');
                break;
            }
        }

        if (pending.length) await flush(pending);

        if (accepted === 0) {
            ctx.log.warning(`No businesses found for ${task.trade} in ${task.location}.`);
        }
    }
}
