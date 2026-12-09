/**
 * Scrape-by-URL feature.
 *
 * Pasted job links are resolved against one live-feed pass (matched rows
 * carry the full structured fields). A link whose job has left the live
 * feed still yields a row: its apply destination is resolved and exported
 * with the fields that are available — nothing is dropped.
 */

import type { JobRecord, NormalizedInput, RunContext } from '../types.js';
import { emptyJobRecord } from '../types.js';
import type { RunState } from '../utils/runState.js';
import type { WorkingNomadsClient } from '../utils/workingNomadsClient.js';
import { extractJobId, feedJobToRecord } from '../utils/mapping.js';
import { LogMessages } from '../utils/actorLog.js';
import { pushRecord } from './jobsSearch.js';

function isJobUrl(url: string): boolean {
    try {
        const parsed = new URL(url);
        return parsed.hostname.toLowerCase().includes('workingnomads.com') && parsed.pathname.includes('/job/');
    } catch {
        return false;
    }
}

/**
 * Run the scrape-by-URL feature: match each pasted link against the live
 * feed, enrich in place when asked, and stream rows as they are finalized.
 */
export async function runScrapeByUrl(
    input: NormalizedInput,
    client: WorkingNomadsClient,
    ctx: RunContext,
    state: RunState,
): Promise<void> {
    const urls = [...new Set(input.jobUrls.map((u) => u.trim()).filter(Boolean))];
    if (!urls.length) return;

    ctx.log.info(LogMessages.urlsStart(urls.length));
    const feed = await client.fetchFeed();
    const byId = new Map<string, (typeof feed)[number]>();
    for (const row of feed) {
        const id = extractJobId(row.url ?? '');
        if (id && !byId.has(id)) byId.set(id, row);
    }

    for (const url of urls) {
        if (!state.canContinue()) return;
        if (!isJobUrl(url)) {
            ctx.log.warning(LogMessages.urlsSkip);
            continue;
        }
        const id = extractJobId(url);
        const match = id ? byId.get(id) : undefined;

        let record: JobRecord;
        if (match) {
            record = feedJobToRecord(match, null, 'scrape_by_url');
            // The pasted link is canonical for this row.
            record.jobUrl = url;
        } else {
            // Left the live feed (or brand new): still export a row with
            // what we can resolve — never drop a pasted link.
            record = emptyJobRecord();
            record.featureType = 'scrape_by_url';
            record.source = 'job_link';
            record.jobId = id;
            record.jobUrl = url;
            record.remote = true;
            record.scrapedAt = new Date().toISOString();
        }

        if (input.enableJobDetails || !match) {
            try {
                const applyUrl = await client.resolveApplyUrl(url);
                if (applyUrl) record.applyUrl = applyUrl;
            } catch {
                // Best-effort — the row is exported either way.
            }
            record.detailsFetched = true;
        }

        const ok = await pushRecord(record, ctx, state);
        if (!ok) return;
    }
}
