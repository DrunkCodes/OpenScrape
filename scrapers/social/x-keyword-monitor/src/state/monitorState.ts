/**
 * Incremental monitor state.
 *
 * Apify Actor runs are ISOLATED processes — the default per-run key-value store
 * is NOT shared across runs. To remember what was seen on the previous scheduled
 * run we persist state in a NAMED key-value store (account-wide, survives runs).
 * The `stateKey` input namespaces the record inside that store so independent
 * schedules can track their own watermarks without colliding.
 */

import { readFileSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { dirname } from 'node:path';
import { STATE_STORE_NAME, STATE_VERSION } from '../config/constants.js';
import type { MonitorState, QueryState } from '../types.js';

/** A stateKey-scoped persistence handle. */
export interface StateStore {
    load(): Promise<MonitorState>;
    save(state: MonitorState): Promise<void>;
}

export function emptyState(): MonitorState {
    return { version: STATE_VERSION, queries: {} };
}

/** Coerce an unknown persisted value into a valid MonitorState. */
export function normalizeState(raw: unknown): MonitorState {
    if (!raw || typeof raw !== 'object') return emptyState();
    const obj = raw as Record<string, unknown>;
    const queries =
        obj.queries && typeof obj.queries === 'object' && !Array.isArray(obj.queries)
            ? (obj.queries as Record<string, QueryState>)
            : {};
    return { version: STATE_VERSION, queries: { ...queries } };
}

export function getQueryState(state: MonitorState, query: string): QueryState | null {
    return state.queries[query] ?? null;
}

export function setQueryState(state: MonitorState, query: string, entry: QueryState): void {
    state.queries[query] = entry;
}

/**
 * Named-store backed state store for production Apify runs. Persists across
 * scheduled runs because the store is opened by name, not per run.
 */
export function createApifyStateStore(stateKey: string): StateStore {
    return {
        async load() {
            const { Actor } = await import('apify');
            const store = await Actor.openKeyValueStore(STATE_STORE_NAME);
            const raw = await store.getValue<unknown>(stateKey);
            return normalizeState(raw);
        },
        async save(state) {
            const { Actor } = await import('apify');
            const store = await Actor.openKeyValueStore(STATE_STORE_NAME);
            await store.setValue(stateKey, state);
        },
    };
}

/**
 * File-backed state store for local development. The file holds a map of
 * stateKey -> MonitorState so multiple local keys can coexist.
 */
export function createFileStateStore(filePath: string, stateKey: string): StateStore {
    const readAll = (): Record<string, MonitorState> => {
        if (!existsSync(filePath)) return {};
        try {
            const parsed = JSON.parse(readFileSync(filePath, 'utf8'));
            return parsed && typeof parsed === 'object' ? parsed : {};
        } catch {
            return {};
        }
    };
    return {
        async load() {
            return normalizeState(readAll()[stateKey]);
        },
        async save(state) {
            const all = readAll();
            all[stateKey] = state;
            mkdirSync(dirname(filePath), { recursive: true });
            writeFileSync(filePath, JSON.stringify(all, null, 2), 'utf8');
        },
    };
}

/** In-memory state store for tests; retains state across load/save calls. */
export function createMemoryStateStore(initial?: MonitorState): StateStore {
    let current: MonitorState = initial ? normalizeState(initial) : emptyState();
    return {
        async load() {
            return normalizeState(current);
        },
        async save(state) {
            current = normalizeState(state);
        },
    };
}
