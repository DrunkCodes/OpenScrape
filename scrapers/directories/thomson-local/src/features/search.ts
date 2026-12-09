/**
 * Business search.
 *
 * Results are collected page by page and pushed in small enriched chunks, so
 * the dataset grows live and memory stays bounded on large runs. Business
 * details enrich the same row — they never filter a business out.
 */
import type { BusinessRecord, DatasetRecord, NormalizedInput, RunLogger } from '../types.js';
import type { ThomsonLocalClient } from '../utils/thomsonlocalClient.js';
import { searchUrl } from '../utils/slugs.js';
import { mergeBusiness, parseBusinessPage, parseSearchListing } from '../utils/parse.js';
import { dedupeKeyFor } from '../utils/mapping.js';
import { discoverEmailsFromWebsite } from '../utils/emailDiscovery.js';
import { DETAIL_CONCURRENCY, mapWithConcurrency } from '../utils/concurrency.js';
import { FailureMessages } from '../utils/safeLog.js';

/** Stream results out while the run continues. */
const STREAM_CHUNK = 5;

export interface FeatureContext {
    pushData: (record: DatasetRecord) => Promise<boolean>;
    log: RunLogger;
    webhook: { url: string; format: 'json' | 'slack' };
    state: { canContinue: () => boolean };
}

/** Enrich one row in place: full profile first, then optional email read. */
export async function enrichRecord(
    record: BusinessRecord,
    input: NormalizedInput,
    client: ThomsonLocalClient,
    ctx: FeatureContext,
): Promise<BusinessRecord> {
    let out = record;

    if (input.enableBusinessDetails && out.profileUrl) {
        try {
            const { body, status } = await client.fetchHtml(out.profileUrl);
            if (status === 200 && body.length > 3_000) {
                out = mergeBusiness(out, parseBusinessPage(body, out, { maxReviews: input.maxReviewsPerBusiness }));
            }
        } catch {
            // Business details are best-effort — the row is still exported.
        }
    }

    if (input.enableContactDiscovery) {
        out = { ...out, contactDiscovery: true };
    }

    // Read the business's own website for a contact email. Runs last so it can
    // use a website the profile page just supplied.
    if (input.fetchEmails && out.website && ctx.state.canContinue()) {
        try {
            out = await discoverEmailsFromWebsite(client, out);
        } catch {
            // Email discovery is best-effort — the row is still exported.
        }
    }

    return out;
}

export async function runSearchFeature(
    input: NormalizedInput,
    client: ThomsonLocalClient,
    ctx: FeatureContext,
): Promise<void> {
    const state = { canContinue: () => ctx.state.canContinue() };
    void state;
    const maxPages = Math.max(1, Math.min(input.maxPagesPerTask, 50));
    const concurrency = Math.max(1, Math.min(input.concurrency, 8));

    for (const task of input.searchTasks) {
        if (!ctx.state.canContinue()) break;

        const meta = {
            keyword: task.keyword,
            location: task.location,
            taskIndex: task.taskIndex,
            taskLabel: task.label,
        };

        ctx.log.info(
            `Task ${task.taskIndex + 1}: "${task.keyword}" in "${task.location}" (max ${task.maxResults}, up to ${maxPages} result pages)`,
        );

        const seen = new Set<string>();
        let pending: BusinessRecord[] = [];
        let accepted = 0;

        const flush = async (chunk: BusinessRecord[]): Promise<boolean> => {
            if (!chunk.length) return ctx.state.canContinue();

            const enriched = await mapWithConcurrency(
                chunk,
                Math.min(concurrency, DETAIL_CONCURRENCY),
                async (record) => {
                    if (!ctx.state.canContinue()) return record;
                    return enrichRecord(record, input, client, ctx);
                },
            );

            for (const record of enriched) {
                if (!ctx.state.canContinue()) return false;
                const ok = await ctx.pushData(record as DatasetRecord);
                if (!ok) return false;
            }
            return ctx.state.canContinue();
        };

        for (let page = 1; page <= maxPages; page += 1) {
            if (!ctx.state.canContinue() || accepted >= task.maxResults) break;

            const url = searchUrl(task.keywordSlug, task.locationSlug, page);
            try {
                const { body, status } = await client.fetchHtml(url);
                if (status === 404) {
                    ctx.log.warning(FailureMessages.notFound);
                    break;
                }

                const found = parseSearchListing(body, meta);
                let added = 0;
                for (const record of found) {
                    if (accepted >= task.maxResults) break;
                    const key = dedupeKeyFor(record);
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
                ctx.log.warning(FailureMessages.busyFinal);
                break;
            }
        }

        if (pending.length) await flush(pending);

        if (accepted === 0) {
            ctx.log.warning(`No businesses found for ${task.keyword} in ${task.location}.`);
        }
    }
}
