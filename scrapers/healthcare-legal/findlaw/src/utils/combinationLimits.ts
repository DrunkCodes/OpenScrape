/**
 * Per-task export caps.
 *
 * Every task row in the input carries its own optional cap; when it is left
 * empty the section default applies. This module holds those defaults plus the
 * resolver used for inputs saved by earlier versions, which expressed caps as a
 * separate override table instead of a column on the task row.
 */
import type { CombinationLimitRow } from '../types.js';

/** Default sample size per task — deliberately small, raised per task or per run. */
export const DEFAULT_RESULTS_PER_TASK = 10;

/** Highest a single task cap may be set to. */
export const MAX_RESULTS_PER_TASK = 100_000;

export interface Combination {
    practiceArea?: string;
    state: string;
    city?: string;
}

function norm(value: string | undefined): string {
    return (value ?? '').trim().toLowerCase();
}

function fieldMatches(expected: string | undefined, actual: string | undefined): boolean {
    if (!expected || !expected.trim()) return true;
    return norm(expected) === norm(actual);
}

/** Resolve a legacy override cap: first matching row wins, else the default. */
export function resolveCombinationLimit(
    combo: Combination,
    defaultLimit: number,
    overrides?: CombinationLimitRow[],
): number {
    for (const row of overrides ?? []) {
        const limit = Number(row?.maxResults);
        if (!Number.isFinite(limit) || limit < 1) continue;
        if (!fieldMatches(row.practiceArea, combo.practiceArea)) continue;
        if (!fieldMatches(row.state, combo.state)) continue;
        if (!fieldMatches(row.city, combo.city)) continue;
        return Math.min(Math.floor(limit), MAX_RESULTS_PER_TASK);
    }
    return Math.min(Math.max(1, Math.floor(defaultLimit)), MAX_RESULTS_PER_TASK);
}

/** Short human-readable label for logs — no collection detail, just the scope. */
export function describeCombination(combo: Combination): string {
    const parts = [combo.practiceArea, combo.city, combo.state].filter(Boolean);
    return parts.join(' / ');
}
