import type { FeatureType, UserRecord } from '../types.js';
import { accountAgeDays, absoluteRedditUrl, utcIsoFromUnix } from '../utils/fields.js';

type RawData = Record<string, unknown>;

function asString(value: unknown): string | null {
    return typeof value === 'string' && value.length ? value : null;
}

function asNumber(value: unknown): number | null {
    return typeof value === 'number' && !Number.isNaN(value) ? value : null;
}

function asBoolean(value: unknown): boolean | null {
    return typeof value === 'boolean' ? value : null;
}

export function parseUser(
    raw: RawData,
    featureType: FeatureType,
    options: {
        includeRaw?: boolean;
        searchQuery?: string;
        sourceUrl?: string;
        detectedType?: string;
    } = {},
): UserRecord {
    const createdUtc = asNumber(raw.created_utc);
    const subreddit = raw.subreddit as RawData | undefined;

    return {
        featureType,
        id: asString(raw.id) ?? '',
        name: asString(raw.name) ?? '',
        fullname: asString(raw.id) ? `t2_${asString(raw.id)}` : '',
        createdUtc,
        createdAtISO: utcIsoFromUnix(createdUtc),
        accountAgeDays: accountAgeDays(createdUtc),
        linkKarma: asNumber(raw.link_karma),
        commentKarma: asNumber(raw.comment_karma),
        totalKarma: asNumber(raw.total_karma),
        awarderKarma: asNumber(raw.awarder_karma),
        awardeeKarma: asNumber(raw.awardee_karma),
        isGold: asBoolean(raw.is_gold),
        isMod: asBoolean(raw.is_mod),
        isEmployee: asBoolean(raw.is_employee),
        verified: asBoolean(raw.verified),
        hasVerifiedEmail: asBoolean(raw.has_verified_email),
        iconImg: asString(raw.icon_img)?.replace(/&amp;/g, '&') ?? null,
        snoovatarImg: asString(raw.snoovatar_img)?.replace(/&amp;/g, '&') ?? null,
        acceptFollowers: asBoolean(raw.accept_followers),
        subredditProfile: subreddit
            ? {
                  title: asString(subreddit.title),
                  publicDescription: asString(subreddit.public_description),
                  subscribers: asNumber(subreddit.subscribers),
              }
            : null,
        searchQuery: options.searchQuery ?? null,
        sourceUrl: options.sourceUrl ?? null,
        detectedType: options.detectedType ?? null,
        scrapedAt: new Date().toISOString(),
        raw: options.includeRaw ? raw : undefined,
    };
}

export function mapSearchUsers(
    listing: { children?: Array<{ kind: string; data: RawData }> },
    featureType: FeatureType,
    options: { includeRaw?: boolean; searchQuery?: string } = {},
): UserRecord[] {
    const users: UserRecord[] = [];
    for (const child of listing.children ?? []) {
        if (child.kind !== 't2') continue;
        users.push(parseUser(child.data, featureType, { includeRaw: options.includeRaw, searchQuery: options.searchQuery }));
    }
    return users;
}

export function userProfileUrl(username: string): string {
    return absoluteRedditUrl(`/user/${username}`) ?? `https://www.reddit.com/user/${username}`;
}
