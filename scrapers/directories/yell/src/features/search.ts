/**
 * Business search.
 *
 * Results are collected page by page and pushed in small enriched chunks, so the
 * dataset grows live and memory stays bounded on large runs. Business details
 * enrich the same row — they never filter a business out.
 */
import type { BusinessRecord, DatasetRecord, NormalizedInput, RunLogger } from '../types.js';
import type { YellClient } from '../utils/yellClient.js';
import { RunState } from '../utils/runState.js';
import { searchUrl } from '../utils/slugs.js';
import { mergeBusiness, parseBusinessPage, parseSearchListing } from '../utils/parse.js';
import { applyContactDiscovery } from '../utils/mapping.js';
import { discoverWebsiteAndContacts } from '../utils/websiteDiscovery.js';
import { discoverEmailsFromWebsite } from '../utils/emailDiscovery.js';
import { mapWithConcurrency } from '../utils/concurrency.js';
import { FailureMessages } from '../utils/safeLog.js';

/** Stream results out while the run continues. */
const STREAM_CHUNK = 5;

export interface FeatureContext {
    pushData: (record: DatasetRecord) => Promise<boolean>;
    log: RunLogger;
    webhook: { url: string; format: 'json' | 'slack' };
    state: { canContinue: () => boolean };
}

/** Enrich one row in place: full details first, then optional lead details. */
export async function enrichRecord(
    record: BusinessRecord,
    input: NormalizedInput,
    client: YellClient,
    ctx: FeatureContext,
    state: RunState,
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

    if (input.enableContactDiscovery && ctx.state.canContinue() && state.canContinue()) {
        try {
            const found = await discoverWebsiteAndContacts(client, {
                name: out.name,
                town: out.town || out.location,
                category: out.primaryCategory ?? out.searchKeywords,
                phoneHint: out.phone,
                websiteHint: out.website,
            });
            if (found.website || found.emails.length || found.phones.length) {
                out = applyContactDiscovery(out, found, record.phone);
            }
        } catch {
            // Lead details are best-effort — the row is still exported.
        }
    }

    // Read the business's own website for a contact email. Runs last so it can
    // use a website the detail page or lead details just supplied.
    if (input.fetchEmails && out.website && ctx.state.canContinue() && state.canContinue()) {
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
    client: YellClient,
    ctx: FeatureContext,
): Promise<void> {
    const state = new RunState(input.maxItems);
    const maxPages = Math.max(1, Math.min(input.maxPagesPerTask, 50));
    const concurrency = Math.max(1, Math.min(input.concurrency, 8));

    for (const task of input.searchTasks) {
        if (!ctx.state.canContinue() || !state.canContinue()) break;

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
            if (!chunk.length) return ctx.state.canContinue() && state.canContinue();

            const enriched = await mapWithConcurrency(chunk, concurrency, async (record) => {
                if (!ctx.state.canContinue() || !state.canContinue()) return record;
                return enrichRecord(record, input, client, ctx, state);
            });

            for (const record of enriched) {
                if (!ctx.state.canContinue() || !state.canContinue()) return false;
                const slot = state.claimSlot(record.businessId || record.profileUrl);
                if (slot === 'stop') return false;
                if (slot === 'dup') continue;
                await ctx.pushData(record as DatasetRecord);
            }
            return ctx.state.canContinue() && state.canContinue();
        };

        for (let page = 1; page <= maxPages; page += 1) {
            if (!ctx.state.canContinue() || !state.canContinue() || accepted >= task.maxResults) break;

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
                    const key = record.businessId || record.profileUrl;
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
