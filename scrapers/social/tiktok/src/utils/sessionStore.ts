/**
 * In-memory + optional disk session crumbs for pure-HTTP reuse.
 * Ported from Video Studio session_store.py
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface TikTokSession {
    saved_at?: number;
    last_mode?: string;
    last_http_ok_at?: number;
    last_http_fail_at?: number;
    last_http_fail_reason?: string;
    last_browser_ok_at?: number;
    device_id?: string;
    odin_id?: string;
    ms_token?: string;
    msToken?: string;
    cookies?: Record<string, string>;
    x_gnarly?: string;
    x_dynosaur?: string;
    /** Last captured signed query template from XHR (fingerprint + tokens). */
    query_template?: Record<string, string>;
    api_path?: string;
    video_count?: number;
    [key: string]: unknown;
}

const DEFAULT_TTL_SEC = 6 * 3600;
const PROJECT_ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const STORE_PATH = resolve(PROJECT_ROOT, 'storage', 'tiktok_http_session.json');

let memorySession: TikTokSession | null = null;

export function loadSession(): TikTokSession | null {
    if (memorySession) return memorySession;
    if (!existsSync(STORE_PATH)) return null;
    try {
        const data = JSON.parse(readFileSync(STORE_PATH, 'utf-8')) as TikTokSession;
        if (!data || typeof data !== 'object') return null;
        memorySession = data;
        return data;
    } catch {
        return null;
    }
}

export function saveSession(payload: TikTokSession): void {
    const next = { ...payload, saved_at: Date.now() / 1000 };
    memorySession = next;
    try {
        mkdirSync(dirname(STORE_PATH), { recursive: true });
        writeFileSync(STORE_PATH, JSON.stringify(next, null, 2), 'utf-8');
    } catch {
        // disk optional on Apify — memory still works
    }
}

export function sessionIsFresh(data: TikTokSession | null, ttlSec = DEFAULT_TTL_SEC): boolean {
    if (!data?.saved_at) return false;
    return Date.now() / 1000 - data.saved_at < ttlSec;
}

/** Gnarly tokens are one-shot; only reuse if very fresh (< 2 min). */
export function sessionIsReusable(session: TikTokSession): boolean {
    const saved = Number(session.saved_at || 0);
    return saved > 0 && Date.now() / 1000 - saved < 120;
}

export function markHttpOk(extra?: Partial<TikTokSession>): void {
    const current = loadSession() ?? {};
    saveSession({
        ...current,
        last_http_ok_at: Date.now() / 1000,
        last_mode: 'http',
        ...extra,
    });
}

export function markHttpFail(reason: string): void {
    const current = loadSession() ?? {};
    saveSession({
        ...current,
        last_http_fail_at: Date.now() / 1000,
        last_http_fail_reason: reason.slice(0, 300),
        last_mode: 'http_failed',
    });
}

export function markBrowserRefresh(extra?: Partial<TikTokSession>): void {
    const current = loadSession() ?? {};
    saveSession({
        ...current,
        last_browser_ok_at: Date.now() / 1000,
        last_mode: 'browser_xhr',
        ...extra,
    });
}

export function deviceIds(session?: TikTokSession | null): { deviceId: string; odinId: string } {
    if (session?.device_id && session?.odin_id) {
        return { deviceId: String(session.device_id), odinId: String(session.odin_id) };
    }
    const base = Math.floor((Date.now() % 10 ** 10));
    const deviceId = String(7100000000000000000n + BigInt(base) + BigInt(Math.floor(Math.random() * 9999)));
    const odinId = String(7100000000000000000n + BigInt(base) + BigInt(10000 + Math.floor(Math.random() * 89999)));
    return { deviceId, odinId };
}
