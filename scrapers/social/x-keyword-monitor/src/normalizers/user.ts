/**
 * Normalize upstream user objects to canonical User shape.
 */

import type { CanonicalUser } from '../types.js';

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
    return typeof value === 'boolean' ? value : null;
}

function strArray(value: unknown): string[] {
    if (!Array.isArray(value)) return [];
    return value.map((v) => str(v)).filter((v): v is string => Boolean(v));
}

export function buildUserUrl(username: string | null): string | null {
    if (!username) return null;
    return `https://x.com/${username.replace(/^@+/, '')}`;
}

/** Whole days between an ISO date and now; null when unparseable. */
function daysSince(iso: string | null, now: number): number | null {
    if (!iso) return null;
    const t = Date.parse(iso);
    if (Number.isNaN(t)) return null;
    return Math.max(0, Math.floor((now - t) / 86_400_000));
}

/** Pull professional type + category labels from the nested professional object. */
function extractProfessional(raw: unknown): { type: string | null; categories: string[] } {
    if (!raw || typeof raw !== 'object') return { type: null, categories: [] };
    const p = raw as Record<string, unknown>;
    const type = str(p.type);
    const categories: string[] = [];
    if (Array.isArray(p.category)) {
        for (const c of p.category) {
            if (typeof c === 'string') {
                const s = str(c);
                if (s) categories.push(s);
            } else if (c && typeof c === 'object') {
                const name = str((c as Record<string, unknown>).name);
                if (name) categories.push(name);
            }
        }
    }
    return { type, categories };
}

export function normalizeUser(raw: unknown, now = Date.now()): CanonicalUser {
    if (!raw || typeof raw !== 'object') {
        return emptyUser();
    }

    const u = raw as Record<string, unknown>;
    const legacy =
        u.legacy && typeof u.legacy === 'object' ? (u.legacy as Record<string, unknown>) : {};
    const merged = { ...legacy, ...u };

    const username = str(merged.username) ?? str(merged.screen_name);
    const id = str(merged.id) ?? str(merged.id_str) ?? str(merged.rest_id);
    const createdAt = str(merged.createdAt) ?? str(merged.created_at);
    const professional = extractProfessional(merged.professional);

    return {
        id,
        username,
        displayName: str(merged.name) ?? str(merged.displayName),
        bio: str(merged.bio) ?? str(merged.description),
        url: buildUserUrl(username),
        followersCount: num(merged.followerCount) ?? num(merged.followers_count),
        followingCount:
            num(merged.followingCount) ?? num(merged.friends_count) ?? num(merged.following_count),
        tweetCount: num(merged.tweetCount) ?? num(merged.statusesCount) ?? num(merged.statuses_count),
        listedCount: num(merged.listedCount) ?? num(merged.listed_count),
        mediaCount: num(merged.mediaCount) ?? num(merged.media_count),
        favoritesCount: num(merged.favoritesCount) ?? num(merged.favourites_count),
        verified: bool(merged.verified),
        isBlueVerified: bool(merged.isBlueVerified) ?? bool(merged.is_blue_verified),
        verifiedType: str(merged.verifiedType) ?? str(merged.verified_type),
        verifiedSince: str(merged.verifiedSince),
        isIdentityVerified: bool(merged.isIdentityVerified),
        isProtected: bool(merged.isProtected) ?? bool(merged.protected),
        professionalType: professional.type,
        professionalCategories: professional.categories,
        location: str(merged.location),
        website: str(merged.website) ?? str(merged.url),
        createdAt,
        accountAgeDays: daysSince(createdAt, now),
        profileImageUrl:
            str(merged.avatar) ?? str(merged.profileImageUrl) ?? str(merged.profile_image_url_https),
        profileBannerUrl:
            str(merged.banner) ?? str(merged.profileBannerUrl) ?? str(merged.profile_banner_url),
        profileImageShape: str(merged.profileImageShape),
        pinnedTweetIds: strArray(merged.pinnedTweetIds),
        withheldInCountries: strArray(merged.withheldInCountries),
        possiblySensitive: bool(merged.possiblySensitive),
        defaultProfile: bool(merged.defaultProfile),
        defaultProfileImage: bool(merged.defaultProfileImage),
    };
}

export function emptyUser(): CanonicalUser {
    return {
        id: null,
        username: null,
        displayName: null,
        bio: null,
        url: null,
        followersCount: null,
        followingCount: null,
        tweetCount: null,
        listedCount: null,
        mediaCount: null,
        favoritesCount: null,
        verified: null,
        isBlueVerified: null,
        verifiedType: null,
        verifiedSince: null,
        isIdentityVerified: null,
        isProtected: null,
        professionalType: null,
        professionalCategories: [],
        location: null,
        website: null,
        createdAt: null,
        accountAgeDays: null,
        profileImageUrl: null,
        profileBannerUrl: null,
        profileImageShape: null,
        pinnedTweetIds: [],
        withheldInCountries: [],
        possiblySensitive: null,
        defaultProfile: null,
        defaultProfileImage: null,
    };
}
