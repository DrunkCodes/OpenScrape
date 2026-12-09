// ============================================================================
// Search Feature - Practice area + location discovery
//
// Speed model (same as the Google Maps actor): each page batch is handed to
// the runner the moment it is parsed, so enrichment runs in parallel with
// collecting the next page — no collect-everything-then-enrich stall.
// ============================================================================

import { parseSearchResults } from '../parsers/search.js';
import type { LawyerRecord, NormalizedInput } from '../types.js';
import type { HttpClient } from './client.js';
import { warmSession, type WarmupResult } from './warmSession.js';
import {
    buildPaginationUrl,
    generateUrlVariants,
    parseCityFromLocation,
    parseStateFromLocation,
} from './slugs.js';

export interface SearchTaskOptions {
    practiceArea: string;
    location: string;
    target: number;
    /** Poll before each fetch so the runner can stop at the global budget. */
    canContinue: () => boolean;
    /**
     * Called with each page batch as soon as it is parsed (pipelined with
     * collection). Return false to stop the task.
     */
    onPage: (rows: LawyerRecord[]) => Promise<boolean>;
}

/**
 * Collect lawyer rows for one search task, streaming each page batch to
 * `onPage` as it arrives.
 */
export async function runSearchTask(
    input: NormalizedInput,
    client: HttpClient,
    options: SearchTaskOptions,
): Promise<number> {
    const state = input.stateHint || parseStateFromLocation(options.location);
    const city = parseCityFromLocation(options.location);
    const variants = generateUrlVariants(options.practiceArea, state, city);

    let totalTaken = 0;
    const seen = new Set<string>();
    let stopped = false;

    const takeFrom = (rows: LawyerRecord[]): LawyerRecord[] => {
        const taken: LawyerRecord[] = [];
        for (const row of rows) {
            if (totalTaken + taken.length >= options.target) break;
            if (input.minRating != null && (row.rating == null || row.rating < input.minRating)) continue;

            const key = (row.profileUrl || row.name || '').toLowerCase();
            if (key && seen.has(key)) continue;
            if (key) seen.add(key);

            taken.push(row);
        }
        return taken;
    };

    const absorb = async (rows: LawyerRecord[]): Promise<void> => {
        const batch = takeFrom(rows);
        if (!batch.length) return;
        totalTaken += batch.length;
        if (!(await options.onPage(batch))) {
            stopped = true;
        }
    };

    // Try each listing variant until one yields results — with a second
    // cool-down pass, because short busy spells usually clear quickly.
    let workingUrl: string | null = null;
    for (let pass = 0; pass < 2 && !workingUrl && !stopped; pass += 1) {
        if (pass > 0) {
            await new Promise((r) => setTimeout(r, 6000 + Math.random() * 3000));
        }
        for (const variant of variants) {
            if (!options.canContinue() || totalTaken >= options.target || stopped) break;

            const result = await client.fetchWithRetry(variant.url);

            if (result.statusCode === 200 && result.body.length > 2000) {
                const parsed = parseSearchResults(
                    result.body,
                    variant.url,
                    options.practiceArea,
                    options.location,
                );

                if (parsed.length > 0) {
                    workingUrl = variant.url;
                    await absorb(parsed);
                    break;
                }
            }
        }
    }

    // Walk deeper into the listing for more results. No artificial pauses —
    // rotation + retry handles busy spells (same model as Google Maps).
    if (workingUrl) {
        for (let page = 2; page <= input.maxDepthPerTask; page += 1) {
            if (!options.canContinue() || totalTaken >= options.target || stopped) break;

            const pageUrl = buildPaginationUrl(workingUrl, page);
            const result = await client.fetchWithRetry(pageUrl);

            if (result.statusCode === 200 && result.body.length > 2000) {
                const pageRows = parseSearchResults(
                    result.body,
                    pageUrl,
                    options.practiceArea,
                    options.location,
                );

                if (pageRows.length === 0) break;
                const before = totalTaken;
                await absorb(pageRows);
                if (totalTaken === before) break; // all dupes — no more fresh results
            } else {
                break;
            }
        }
    }

    return totalTaken;
}

/**
 * Warm up once per run before the first task — a single light visit (same as
 * Google Maps' one-request warmup). Returns the connection's health so the run
 * can report it without exposing anything about the route.
 */
export async function ensureWarmSession(client: HttpClient): Promise<WarmupResult> {
    return warmSession(client);
}
