/**
 * Wall-clock budget of the current run.
 *
 * On the platform the run is stopped at a fixed time. Knowing that moment lets
 * a long collection wrap up cleanly with the results already gathered instead of
 * being cut off mid-flight.
 */
import { RUN_DEADLINE_RESERVE_MS } from '../config/constants.js';

/** Parses the platform's run deadline, leaving time to finish up gracefully. */
export function resolveRunDeadline(reserveMs = RUN_DEADLINE_RESERVE_MS): Date | null {
    const raw = process.env.ACTOR_TIMEOUT_AT?.trim() ?? process.env.APIFY_TIMEOUT_AT?.trim();
    if (!raw) return null;
    const parsed = new Date(raw);
    if (Number.isNaN(parsed.getTime())) return null;
    return new Date(parsed.getTime() - reserveMs);
}
