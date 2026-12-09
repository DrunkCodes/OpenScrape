/**
 * Normalize varied upstream user objects into one canonical, flat User shape.
 * The data source mixes field names (followerCount vs followers_count,
 * avatar vs profileImageUrl, …); we always emit the same keys and types.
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

export function buildUserUrl(username: string | null): string | null {
    if (!username) return null;
    return `https://x.com/${username.replace(/^@+/, '')}`;
}

export function normalizeUser(raw: unknown): CanonicalUser {
    if (!raw || typeof raw !== 'object') {
        return emptyUser();
    }

    const u = raw as Record<string, unknown>;
    const legacy =
        u.legacy && typeof u.legacy === 'object' ? (u.legacy as Record<string, unknown>) : {};
    const merged = { ...legacy, ...u };

    const username = str(merged.username) ?? str(merged.screen_name);
    const id = str(merged.id) ?? str(merged.id_str) ?? str(merged.rest_id);

    return {
        id,
        username,
        displayName: str(merged.name) ?? str(merged.displayName),
        bio: str(merged.bio) ?? str(merged.description),
        url: buildUserUrl(username),
        followersCount: num(merged.followerCount) ?? num(merged.followers_count),
        followingCount: num(merged.followingCount) ?? num(merged.friends_count) ?? num(merged.following_count),
        tweetCount: num(merged.statusesCount) ?? num(merged.tweetCount) ?? num(merged.statuses_count),
        listedCount: num(merged.listedCount) ?? num(merged.listed_count),
        mediaCount: num(merged.mediaCount) ?? num(merged.media_count),
        verified: typeof merged.verified === 'boolean' ? merged.verified : null,
        isBlueVerified:
            typeof merged.isBlueVerified === 'boolean'
                ? merged.isBlueVerified
                : typeof merged.is_blue_verified === 'boolean'
                  ? merged.is_blue_verified
                  : null,
        verifiedType: str(merged.verifiedType) ?? str(merged.verified_type),
        isProtected:
            typeof merged.isProtected === 'boolean'
                ? merged.isProtected
                : typeof merged.protected === 'boolean'
                  ? merged.protected
                  : null,
        location: str(merged.location),
        website: str(merged.website) ?? str(merged.url),
        createdAt: str(merged.createdAt) ?? str(merged.created_at),
        profileImageUrl:
            str(merged.avatar) ??
            str(merged.profileImageUrl) ??
            str(merged.profile_image_url_https),
        profileBannerUrl: str(merged.profileBannerUrl) ?? str(merged.profile_banner_url),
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
        verified: null,
        isBlueVerified: null,
        verifiedType: null,
        isProtected: null,
        location: null,
        website: null,
        createdAt: null,
        profileImageUrl: null,
        profileBannerUrl: null,
    };
}
