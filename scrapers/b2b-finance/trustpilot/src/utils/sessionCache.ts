/**
 * Warm-session cache.
 *
 * The site's connection challenge is only cleared by a short browser warm-up.
 * The session cookie that warm-up hands back is not tied to the exit address,
 * so one successful warm-up can be reused by later runs: they start collecting
 * straight away instead of paying the browser cost again.
 *
 * A cached session is best-effort: when it goes stale the collector simply
 * warms up again, so a stale entry never fails a run. Only the session cookie
 * is stored here — never credentials or route details.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

export interface SessionCache {
    load(): Promise<string | undefined>;
    save(cookie: string): Promise<void>;
}

/** The minimal key-value surface needed to cache a session (Apify KeyValueStore compatible). */
export interface SessionKeyValueStore {
    getValue<T = unknown>(key: string): Promise<T | null>;
    setValue<T>(key: string, value: T | null): Promise<void>;
}

interface CachedSession {
    cookie: string;
    savedAt: string;
}

export const SESSION_CACHE_KEY = 'warm-session-v1';

/** Read a cookie out of a stored payload; tolerates missing / malformed values. */
export function parseCachedSession(raw: unknown): string | undefined {
    if (!raw || typeof raw !== 'object') return undefined;
    const cookie = (raw as { cookie?: unknown }).cookie;
    if (typeof cookie !== 'string') return undefined;
    const trimmed = cookie.trim();
    return trimmed ? trimmed : undefined;
}

function cachePayload(cookie: string): CachedSession {
    return { cookie, savedAt: new Date().toISOString() };
}

/** Cache backed by a key-value store (a named Apify store persists between runs). */
export function createStoreSessionCache(
    store: SessionKeyValueStore,
    key: string = SESSION_CACHE_KEY,
): SessionCache {
    return {
        async load(): Promise<string | undefined> {
            try {
                return parseCachedSession(await store.getValue(key));
            } catch {
                return undefined;
            }
        },
        async save(cookie: string): Promise<void> {
            const trimmed = cookie.trim();
            if (!trimmed) return;
            try {
                await store.setValue(key, cachePayload(trimmed));
            } catch {
                // Best effort — a failed write only means the next run warms up again.
            }
        },
    };
}

/** Cache backed by a local file (used by local runs; the file is gitignored). */
export function createFileSessionCache(filePath: string): SessionCache {
    return {
        async load(): Promise<string | undefined> {
            try {
                return parseCachedSession(JSON.parse(await readFile(filePath, 'utf-8')));
            } catch {
                return undefined;
            }
        },
        async save(cookie: string): Promise<void> {
            const trimmed = cookie.trim();
            if (!trimmed) return;
            try {
                await mkdir(dirname(filePath), { recursive: true });
                await writeFile(filePath, JSON.stringify(cachePayload(trimmed)), 'utf-8');
            } catch {
                // Best effort — a failed write only means the next run warms up again.
            }
        },
    };
}
