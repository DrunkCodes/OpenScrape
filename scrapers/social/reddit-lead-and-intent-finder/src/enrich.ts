import type { AuthorProfile, NormalizedInput } from './types.js';
import { parseUser } from './parsers/user.js';
import type { RedditClient } from './utils/redditClient.js';

interface AboutResponse {
    kind?: string;
    data?: Record<string, unknown>;
}

/**
 * Fetches and caches author "about" data so we can filter out bots/throwaways
 * and attach a compact karma/age profile to each lead. Cached per run.
 */
export class AuthorEnricher {
    private readonly cache = new Map<string, AuthorProfile | null>();

    constructor(
        private readonly client: RedditClient,
        private readonly log?: (message: string) => void,
    ) {}

    async getProfile(username: string | null): Promise<AuthorProfile | null> {
        if (!username || username === '[deleted]') return null;
        if (this.cache.has(username)) return this.cache.get(username) ?? null;

        try {
            const payload = await this.client.getJson<AboutResponse>(`/user/${encodeURIComponent(username)}/about`);
            if (!payload?.data) {
                this.cache.set(username, null);
                return null;
            }
            const user = parseUser(payload.data, 'user');
            const profile: AuthorProfile = {
                name: user.name,
                accountAgeDays: user.accountAgeDays,
                totalKarma: user.totalKarma,
                linkKarma: user.linkKarma,
                commentKarma: user.commentKarma,
                verified: user.verified,
                hasVerifiedEmail: user.hasVerifiedEmail,
                isGold: user.isGold,
                isMod: user.isMod,
                isEmployee: user.isEmployee,
                createdAtISO: user.createdAtISO,
            };
            this.cache.set(username, profile);
            return profile;
        } catch (error) {
            this.log?.(`Could not load author profile for u/${username}`);
            this.cache.set(username, null);
            return null;
        }
    }
}

/** Applies minAccountAgeDays / minKarma gates. Returns true when the author passes. */
export function authorPassesGates(profile: AuthorProfile | null, input: NormalizedInput): boolean {
    if (input.minAccountAgeDays > 0) {
        if (profile?.accountAgeDays == null || profile.accountAgeDays < input.minAccountAgeDays) return false;
    }
    if (input.minKarma > 0) {
        const karma = profile?.totalKarma ?? (profile ? (profile.linkKarma ?? 0) + (profile.commentKarma ?? 0) : null);
        if (karma == null || karma < input.minKarma) return false;
    }
    return true;
}
