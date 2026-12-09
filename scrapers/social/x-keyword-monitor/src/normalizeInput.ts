/**
 * Map Apify Console input to normalized internal input with defaults, and
 * assemble the final set of query strings to watch.
 */

import { DEFAULTS } from './config/constants.js';
import type { ActorInput, NormalizedInput, RunMode } from './types.js';
import { resolveMonitorQueries } from './utils/queryBuilder.js';

function arr(value: string[] | undefined): string[] {
    return (value ?? []).map((v) => (typeof v === 'string' ? v : String(v)));
}

function clampInt(value: number | undefined, fallback: number, min: number): number {
    if (value === undefined || Number.isNaN(value)) return fallback;
    const n = Math.floor(value);
    return n < min ? min : n;
}

/** Accept runMode or legacy sinceMode values from older inputs. */
export function normalizeRunMode(input: ActorInput): RunMode {
    const raw = input.runMode ?? input.sinceMode;
    if (raw === 'incremental' || raw === 'new_only') return 'incremental';
    if (raw === 'latest' || raw === 'full') return 'latest';
    return 'latest';
}

export function normalizeInput(input: ActorInput): NormalizedInput {
    const keywords = arr(input.keywords);
    const mentions = arr(input.mentions);
    const rawQueries = arr(input.queries);

    const language = input.language?.trim() ?? '';
    const minLikes = clampInt(input.minLikes, 0, 0);
    const excludeRetweets = input.excludeRetweets ?? false;

    const queries = resolveMonitorQueries(rawQueries, keywords, mentions, {
        language,
        minLikes,
        excludeRetweets,
        maxQueryLength: DEFAULTS.queryMaxLength,
    });

    const runMode = normalizeRunMode(input);
    const useState = runMode === 'incremental';

    const maxNewPerQueryExplicit = input.maxNewPerQuery !== undefined;
    let maxNewPerQuery: number;
    if (maxNewPerQueryExplicit) {
        maxNewPerQuery = clampInt(input.maxNewPerQuery, DEFAULTS.maxNewPerQuery, 0);
    } else if (runMode === 'latest') {
        maxNewPerQuery = DEFAULTS.maxNewPerQuery;
    } else {
        maxNewPerQuery = DEFAULTS.maxNewPerQueryIncremental;
    }

    return {
        queries,
        runMode,
        useState,
        language,
        minLikes,
        excludeRetweets,
        maxNewPerQuery,
        maxItems: clampInt(input.maxItems, DEFAULTS.maxItems, 0),
        webhookUrl: input.webhookUrl?.trim() ?? '',
        webhookBatchSize: clampInt(input.webhookBatchSize, DEFAULTS.webhookBatchSize, 1),
        stateKey: input.stateKey?.trim() || DEFAULTS.stateKey,
        maxRetries: clampInt(input.maxRetries, DEFAULTS.maxRetries, 0),
        retryBaseDelayMs: clampInt(input.retryBaseDelayMs, DEFAULTS.retryBaseDelayMs, 0),
        retryMaxDelayMs: clampInt(input.retryMaxDelayMs, DEFAULTS.retryMaxDelayMs, 0),
        includeRaw: input.includeRaw ?? false,
    };
}
