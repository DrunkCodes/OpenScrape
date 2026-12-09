/**
 * Normalize upstream list objects to the canonical List shape.
 */

import type { CanonicalList } from '../types.js';
import { normalizeUser } from './user.js';

function num(value: unknown): number | null {
    if (value === null || value === undefined) return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
}

function str(value: unknown): string | null {
    if (value === null || value === undefined) return null;
    const s = String(value).trim();
    return s || null;
}

function bool(value: unknown): boolean | null {
    if (typeof value === 'boolean') return value;
    if (value === 'true') return true;
    if (value === 'false') return false;
    return null;
}

/** Peel the `{ data: ... }` envelope (or nested `list`) off an upstream payload. */
export function unwrapListPayload(payload: unknown): Record<string, unknown> {
    if (!payload || typeof payload !== 'object') return {};
    const obj = payload as Record<string, unknown>;
    const data =
        obj.data && typeof obj.data === 'object' && !Array.isArray(obj.data)
            ? (obj.data as Record<string, unknown>)
            : obj;
    const inner =
        data.list && typeof data.list === 'object' && !Array.isArray(data.list)
            ? (data.list as Record<string, unknown>)
            : data;
    return inner;
}

export function normalizeList(raw: unknown, fallbackId?: string): CanonicalList {
    const l = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};

    const mode = str(l.mode);
    const isPrivate =
        bool(l.isPrivate) ??
        bool(l.is_private) ??
        (mode ? mode.toLowerCase() === 'private' : null);

    const ownerRaw = l.owner ?? l.user ?? l.creator;
    const owner = ownerRaw && typeof ownerRaw === 'object' ? normalizeUser(ownerRaw) : null;

    return {
        id: str(l.id) ?? str(l.id_str) ?? str(l.rest_id) ?? (fallbackId ?? null),
        name: str(l.name) ?? str(l.title),
        description: str(l.description),
        memberCount: num(l.memberCount) ?? num(l.member_count) ?? num(l.members_count),
        followerCount: num(l.followerCount) ?? num(l.follower_count) ?? num(l.subscriber_count),
        mode,
        isPrivate,
        owner,
        ownerUsername: owner?.username ?? null,
        createdAt: str(l.createdAt) ?? str(l.created_at),
    };
}
