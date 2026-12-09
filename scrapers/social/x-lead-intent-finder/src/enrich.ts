/**
 * Author enrichment + gating for X. The X equivalent of Reddit karma/age gates:
 * followers, account age, verified/blue badge, and a following-ratio bot heuristic.
 */

import type { ApiClient } from './clients/apiClient.js';
import { API_PATHS } from './config/constants.js';
import { normalizeUser } from './normalizers/user.js';
import type { AuthorProfile, CanonicalUser, NormalizedInput } from './types.js';

function accountAgeDays(createdAt: string | null): number | null {
    if (!createdAt) return null;
    const ts = Date.parse(createdAt);
    if (Number.isNaN(ts)) return null;
    return Math.max(0, Math.floor((Date.now() - ts) / (1000 * 60 * 60 * 24)));
}

function followingRatio(followers: number | null, following: number | null): number | null {
    if (following == null) return null;
    const denom = followers && followers > 0 ? followers : 1;
    return Math.round((following / denom) * 100) / 100;
}

function toProfile(user: CanonicalUser): AuthorProfile {
    return {
        username: user.username,
        name: user.displayName,
        followersCount: user.followersCount,
        followingCount: user.followingCount,
        followingRatio: followingRatio(user.followersCount, user.followingCount),
        tweetCount: user.tweetCount,
        verified: user.verified,
        isBlueVerified: user.isBlueVerified,
        accountAgeDays: accountAgeDays(user.createdAt),
        createdAt: user.createdAt,
        bio: user.bio,
        location: user.location,
    };
}

/** True when the author object already carries the signals gating needs (no fetch required). */
function isComplete(user: CanonicalUser | null): boolean {
    return Boolean(user && user.followersCount != null && user.createdAt != null);
}

export class AuthorEnricher {
    private readonly cache = new Map<string, AuthorProfile | null>();

    constructor(
        private readonly client: ApiClient,
        private readonly log?: (message: string) => void,
    ) {}

    /**
     * Resolve a compact author profile. Prefers the author object already attached to the tweet
     * (search/timeline results carry it) and only calls upstream when data is missing. Cached per run.
     */
    async getProfile(username: string | null, fallback: CanonicalUser | null): Promise<AuthorProfile | null> {
        const handle = username?.replace(/^@+/, '') ?? null;

        if (isComplete(fallback)) {
            const profile = toProfile(fallback as CanonicalUser);
            if (handle) this.cache.set(handle.toLowerCase(), profile);
            return profile;
        }

        if (!handle) return fallback ? toProfile(fallback) : null;
        const key = handle.toLowerCase();
        if (this.cache.has(key)) return this.cache.get(key) ?? null;

        try {
            const payload = await this.client.get<{ data?: unknown }>(API_PATHS.userByUsername, {
                username: handle,
            });
            const data = payload?.data;
            if (!data) {
                const profile = fallback ? toProfile(fallback) : null;
                this.cache.set(key, profile);
                return profile;
            }
            const profile = toProfile(normalizeUser(data));
            this.cache.set(key, profile);
            return profile;
        } catch (error) {
            this.log?.(`Author enrichment failed for @${handle}: ${String(error)}`);
            const profile = fallback ? toProfile(fallback) : null;
            this.cache.set(key, profile);
            return profile;
        }
    }
}

/** Applies follower / account-age / verified / following-ratio gates. Returns true when the author passes. */
export function authorPassesGates(profile: AuthorProfile | null, input: NormalizedInput): boolean {
    if (input.minFollowers > 0) {
        if (profile?.followersCount == null || profile.followersCount < input.minFollowers) return false;
    }
    if (input.minAccountAgeDays > 0) {
        if (profile?.accountAgeDays == null || profile.accountAgeDays < input.minAccountAgeDays) return false;
    }
    if (input.mustBeVerified) {
        const verified = profile?.verified === true || profile?.isBlueVerified === true;
        if (!verified) return false;
    }
    if (input.maxFollowingRatio > 0) {
        if (profile?.followingRatio != null && profile.followingRatio > input.maxFollowingRatio) return false;
    }
    return true;
}
