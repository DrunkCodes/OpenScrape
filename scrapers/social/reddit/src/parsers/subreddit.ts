import type { FeatureType, ModeratorRecord, RuleRecord, SubredditRecord } from '../types.js';
import { absoluteRedditUrl, utcIsoFromUnix } from '../utils/fields.js';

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

export function parseSubreddit(
    raw: RawData,
    featureType: FeatureType,
    options: {
        includeRaw?: boolean;
        rules?: RuleRecord[];
        moderators?: ModeratorRecord[];
        searchQuery?: string;
        sourceUrl?: string;
        detectedType?: string;
    } = {},
): SubredditRecord {
    const createdUtc = asNumber(raw.created_utc);
    const displayName = asString(raw.display_name) ?? asString(raw.name) ?? '';

    return {
        featureType,
        id: asString(raw.id) ?? '',
        fullname: asString(raw.name) ?? (displayName ? `t5_${asString(raw.id)}` : ''),
        displayName,
        title: asString(raw.title),
        publicDescription: asString(raw.public_description),
        description: asString(raw.description),
        descriptionHtml: asString(raw.description_html),
        subscribers: asNumber(raw.subscribers),
        activeUserCount: asNumber(raw.active_user_count ?? raw.accounts_active),
        createdUtc,
        createdAtISO: utcIsoFromUnix(createdUtc),
        over18: asBoolean(raw.over_18),
        subredditType: asString(raw.subreddit_type),
        lang: asString(raw.lang),
        url: absoluteRedditUrl(asString(raw.url) ?? `/r/${displayName}`),
        communityIcon: asString(raw.community_icon)?.replace(/&amp;/g, '&') ?? null,
        iconImg: asString(raw.icon_img)?.replace(/&amp;/g, '&') ?? null,
        bannerImg: asString(raw.banner_img)?.replace(/&amp;/g, '&') ?? null,
        primaryColor: asString(raw.primary_color),
        submissionType: asString(raw.submission_type),
        allowImages: asBoolean(raw.allow_images),
        allowVideos: asBoolean(raw.allow_videos),
        wikiEnabled: asBoolean(raw.wiki_enabled),
        quarantine: asBoolean(raw.quarantine),
        advertiserCategory: asString(raw.advertiser_category),
        rules: options.rules ?? [],
        moderators: options.moderators ?? [],
        searchQuery: options.searchQuery ?? null,
        sourceUrl: options.sourceUrl ?? null,
        detectedType: options.detectedType ?? null,
        scrapedAt: new Date().toISOString(),
        raw: options.includeRaw ? raw : undefined,
    };
}

export function parseRulesPayload(payload: unknown): RuleRecord[] {
    const rules = (payload as { rules?: RawData[] })?.rules;
    if (!Array.isArray(rules)) return [];
    return rules.map((rule) => ({
        shortName: asString(rule.short_name) ?? asString(rule.kind) ?? 'rule',
        description: asString(rule.description) ?? '',
        kind: asString(rule.kind),
    }));
}

export function parseModeratorsPayload(payload: unknown): ModeratorRecord[] {
    const children = (payload as { data?: { children?: Array<{ kind: string; data: RawData }> } })?.data?.children;
    if (!Array.isArray(children)) return [];
    return children
        .filter((child) => child.kind === 't2')
        .map((child) => ({
            name: asString(child.data.name) ?? '',
            permissions: asString(child.data.mod_permissions) ?? null,
        }))
        .filter((mod) => mod.name);
}

export function mapSearchSubreddits(
    listing: { children?: Array<{ kind: string; data: RawData }> },
    featureType: FeatureType,
    options: { includeRaw?: boolean; searchQuery?: string } = {},
): SubredditRecord[] {
    const subreddits: SubredditRecord[] = [];
    for (const child of listing.children ?? []) {
        if (child.kind !== 't5') continue;
        subreddits.push(parseSubreddit(child.data, featureType, { includeRaw: options.includeRaw, searchQuery: options.searchQuery }));
    }
    return subreddits;
}

export function subredditUrl(name: string): string {
    return absoluteRedditUrl(`/r/${name}`) ?? `https://www.reddit.com/r/${name}`;
}
