/**
 * Result delivery — storage + pay-per-event charge in one call.
 *
 * One call both stores a record and charges the configured event, so a billed
 * row is always available to the user, and a row that was never stored is
 * never billed. Failures are reported as what they are: a storage error is a
 * storage error (retried, then surfaced), while only the platform's own
 * charging manager can end a run early.
 *
 * @see https://docs.apify.com/actors/publishing/monetize/pay-per-event#respect-user-spending-limits
 */

import { Actor } from 'apify';
import type { ChargeResultLike } from './spendingLimit.js';
import { conformRecordToSchema } from './datasetSchema.js';

/** Default PPE event name — must match the event configured for the Actor. */
export const DEFAULT_PPE_EVENT_NAME = 'result';

/** Attempts per row before a storage failure is treated as persistent. */
const SAVE_ATTEMPTS = 4;
const SAVE_BACKOFF_MS = [500, 1_500, 4_000];

/**
 * Outcome of storing one row.
 *
 * - `ok` — stored; keep going.
 * - `spending-limit` — the run's charge budget is exhausted. `saved` tells
 *   whether this row landed before the limit was hit.
 * - `save-failed` — the row could not be stored at all; the run cannot deliver
 *   more data and must end with an honest failure.
 */
export type PushOutcome =
    | { ok: true }
    | { ok: false; reason: 'spending-limit'; saved: boolean }
    | { ok: false; reason: 'save-failed'; saved: false; detail: string };

function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
}

/** True when the Actor is monetized per event (i.e. it really charges). */
export function isPayPerEventRun(): boolean {
    try {
        return Actor.getChargingManager().getPricingInfo().isPayPerEvent === true;
    } catch {
        return process.env.ACTOR_TEST_PAY_PER_EVENT === 'true';
    }
}

/**
 * The custom event to charge per row, or `null` when no custom event is
 * configured — in that case the platform charges its own dataset-item event
 * automatically and we must not pass an event name.
 */
export function resolvePpeEventName(): string | null {
    const fromEnv = process.env.PPE_EVENT_NAME?.trim();
    if (fromEnv) return fromEnv.startsWith('apify-') ? null : fromEnv;

    try {
        const prices = Actor.getChargingManager().getPricingInfo().perEventPrices ?? {};
        if (DEFAULT_PPE_EVENT_NAME in prices) return DEFAULT_PPE_EVENT_NAME;
        const custom = Object.keys(prices).find((name) => !name.startsWith('apify-'));
        if (custom) return custom;
        // Synthetic events only — charged automatically on every dataset write.
        return null;
    } catch {
        /* not initialized / local */
    }

    return DEFAULT_PPE_EVENT_NAME;
}

/** The run's maximum charge, when the platform set one. */
export function maxRunChargeUsd(): number | null {
    try {
        const max = Actor.getChargingManager().getMaxTotalChargeUsd();
        return Number.isFinite(max) ? max : null;
    } catch {
        return null;
    }
}

/** How many more rows can still be stored + charged within the run's budget. */
function rowsWithinChargeBudget(): number {
    try {
        const manager = Actor.getChargingManager();
        let room = Number.POSITIVE_INFINITY;
        const eventName = resolvePpeEventName();
        if (eventName) {
            room = Math.min(room, manager.calculateMaxEventChargeCountWithinLimit(eventName));
        }
        for (const name of Object.keys(manager.getPricingInfo().perEventPrices ?? {})) {
            room = Math.min(room, manager.calculateMaxEventChargeCountWithinLimit(name));
        }
        return room;
    } catch {
        // Never block delivery because the budget check itself was unavailable.
        return Number.POSITIVE_INFINITY;
    }
}

/**
 * JSON-safe copy of a record. A single unserializable value (circular
 * reference, BigInt, function, binary blob) must never be able to end a run,
 * so such values are dropped rather than passed through.
 */
export function toSerializableRecord(record: Record<string, unknown>): Record<string, unknown> {
    try {
        const seen = new WeakSet<object>();
        const walk = (value: unknown, depth: number): unknown => {
            if (value === null) return null;
            const type = typeof value;
            if (type === 'string' || type === 'number' || type === 'boolean') {
                return typeof value === 'number' && !Number.isFinite(value) ? null : value;
            }
            if (type === 'bigint') return String(value);
            if (type === 'undefined' || type === 'function' || type === 'symbol') return undefined;
            if (depth > 12 || typeof value !== 'object') return undefined;
            if (value instanceof Date) return value.toISOString();
            if (seen.has(value as object)) return undefined;
            seen.add(value as object);
            if (Array.isArray(value)) {
                return value
                    .map((entry) => walk(entry, depth + 1))
                    .filter((entry) => entry !== undefined);
            }
            const out: Record<string, unknown> = {};
            for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
                const walked = walk(entry, depth + 1);
                if (walked !== undefined) out[key] = walked;
            }
            return out;
        };
        return walk(record, 0) as Record<string, unknown>;
    } catch {
        return record;
    }
}

/** Short, sanitized description of a storage failure (no connection details). */
export function describeStorageError(error: unknown): string {
    if (!(error instanceof Error)) return 'unknown storage error';
    const status = (error as { statusCode?: number; status?: number }).statusCode ?? (error as { status?: number }).status;
    const name = error.name && error.name !== 'Error' ? error.name : 'StorageError';
    const message = String(error.message ?? '')
        .replace(/https?:\/\/\S+/gi, '<url>')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 160);
    const code = status ? ` (status ${status})` : '';
    return message ? `${name}${code}: ${message}` : `${name}${code}`;
}

/**
 * Store one row, charging the configured event for it.
 *
 * Retries transient storage failures; ends the run early only when the run's
 * charge budget is exhausted.
 */
export async function saveRecord(record: unknown): Promise<PushOutcome> {
    // Bring the row in line with the declared dataset schema first: the
    // platform rejects a whole write when one field does not match, and a
    // rejected row costs the run that would have delivered it.
    const { record: conformed } = conformRecordToSchema(record as Record<string, unknown>);
    const payload = toSerializableRecord(conformed);
    const ppe = isPayPerEventRun();
    const eventName = ppe ? resolvePpeEventName() : null;

    // Budget check first: never start work (or a write) the run cannot pay for.
    if (ppe && rowsWithinChargeBudget() <= 0) {
        return { ok: false, reason: 'spending-limit', saved: false };
    }

    let lastError: unknown;
    for (let attempt = 1; attempt <= SAVE_ATTEMPTS; attempt += 1) {
        try {
            const result = (eventName
                ? await Actor.pushData(payload, eventName)
                : await Actor.pushData(payload)) as ChargeResultLike | void;

            if (ppe && result && result.eventChargeLimitReached === true) {
                // The budget cannot cover another row. Whether this one made it
                // through is decided by the charge that was actually made.
                return { ok: false, reason: 'spending-limit', saved: (result.chargedCount ?? 0) > 0 };
            }
            return { ok: true };
        } catch (error) {
            lastError = error;
            if (attempt < SAVE_ATTEMPTS) {
                await sleep(SAVE_BACKOFF_MS[attempt - 1] + Math.floor(Math.random() * 250));
            }
        }
    }

    return { ok: false, reason: 'save-failed', saved: false, detail: describeStorageError(lastError) };
}
