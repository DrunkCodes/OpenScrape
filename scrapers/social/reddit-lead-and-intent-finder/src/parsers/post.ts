import type {
    AwardRecord,
    FeatureType,
    MediaRecord,
    PollRecord,
    PostRecord,
    PreviewImageRecord,
} from '../types.js';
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

function parseAwards(raw: RawData): AwardRecord[] {
    const awards = raw.all_awardings;
    if (!Array.isArray(awards)) return [];
    return awards
        .map((entry) => {
            const award = entry as RawData;
            return {
                name: asString(award.name) ?? 'unknown',
                count: asNumber(award.count) ?? 0,
                iconUrl: asString(award.icon_url) ?? asString(award.icon_url_128),
            };
        })
        .filter((award) => award.count > 0);
}

function parsePreviewImages(raw: RawData): PreviewImageRecord[] {
    const preview = raw.preview as RawData | undefined;
    const images = preview?.images;
    if (!Array.isArray(images)) return [];

    return images
        .map((image) => {
            const source = (image as RawData).source as RawData | undefined;
            return {
                url: asString(source?.url)?.replace(/&amp;/g, '&') ?? null,
                width: asNumber(source?.width),
                height: asNumber(source?.height),
            };
        })
        .filter((image): image is PreviewImageRecord => Boolean(image.url));
}

function parseGallery(raw: RawData): string[] {
    const galleryData = raw.gallery_data as RawData | undefined;
    const mediaMetadata = raw.media_metadata as RawData | undefined;
    if (!galleryData || !mediaMetadata) return [];

    const items = galleryData.items;
    if (!Array.isArray(items)) return [];

    const urls: string[] = [];
    for (const item of items) {
        const mediaId = asString((item as RawData).media_id);
        if (!mediaId) continue;
        const metadata = mediaMetadata[mediaId] as RawData | undefined;
        const preview = metadata?.s as RawData | undefined;
        const url = asString(preview?.u)?.replace(/&amp;/g, '&');
        if (url) urls.push(url);
    }
    return urls;
}

function parseMedia(raw: RawData): MediaRecord | null {
    const redditVideo = (raw.media as RawData | undefined)?.reddit_video as RawData | undefined;
    const secureMedia = (raw.secure_media as RawData | undefined)?.reddit_video as RawData | undefined;
    const video = redditVideo ?? secureMedia;
    if (!video) return null;

    return {
        type: 'video',
        videoUrl: asString(video.fallback_url)?.replace(/&amp;/g, '&') ?? asString(video.hls_url),
        duration: asNumber(video.duration),
        width: asNumber(video.width),
        height: asNumber(video.height),
    };
}

function parsePoll(raw: RawData): PollRecord | null {
    const poll = raw.poll_data as RawData | undefined;
    if (!poll) return null;
    const options = Array.isArray(poll.options)
        ? poll.options.map((option) => asString((option as RawData).text)).filter(Boolean) as string[]
        : [];
    return {
        options,
        totalVotes: asNumber(poll.total_vote_count),
        votingEndUtc: asNumber(poll.voting_end_timestamp),
    };
}

export function parsePost(
    raw: RawData,
    featureType: FeatureType,
    options: {
        includeRaw?: boolean;
        position?: number;
        searchQuery?: string;
        matchedKeyword?: string;
        sourceUrl?: string;
        detectedType?: string;
    } = {},
): PostRecord {
    const createdUtc = asNumber(raw.created_utc);
    const id = asString(raw.id) ?? '';
    const fullname = asString(raw.name) ?? (id ? `t3_${id}` : '');

    return {
        featureType,
        id,
        fullname,
        title: asString(raw.title),
        selftext: asString(raw.selftext),
        selftextHtml: asString(raw.selftext_html),
        url: asString(raw.url),
        permalink: absoluteRedditUrl(asString(raw.permalink)),
        subreddit: asString(raw.subreddit),
        subredditId: asString(raw.subreddit_id),
        subredditSubscribers: asNumber(raw.subreddit_subscribers),
        author: asString(raw.author),
        authorFullname: asString(raw.author_fullname),
        authorFlairText: asString(raw.author_flair_text),
        authorPremium: asBoolean(raw.author_premium),
        createdUtc,
        createdAtISO: utcIsoFromUnix(createdUtc),
        edited: raw.edited === false ? false : asNumber(raw.edited) ?? true,
        score: asNumber(raw.score),
        upvoteRatio: asNumber(raw.upvote_ratio),
        ups: asNumber(raw.ups),
        numComments: asNumber(raw.num_comments),
        numCrossposts: asNumber(raw.num_crossposts),
        nsfw: asBoolean(raw.over_18),
        spoiler: asBoolean(raw.spoiler),
        locked: asBoolean(raw.locked),
        stickied: asBoolean(raw.stickied),
        pinned: asBoolean(raw.pinned),
        archived: asBoolean(raw.archived),
        distinguished: asString(raw.distinguished),
        isOriginalContent: asBoolean(raw.is_original_content),
        isSelf: asBoolean(raw.is_self),
        isVideo: asBoolean(raw.is_video),
        postHint: asString(raw.post_hint),
        domain: asString(raw.domain),
        linkFlairText: asString(raw.link_flair_text),
        thumbnail:
            asString(raw.thumbnail) && !['self', 'default', 'nsfw', 'spoiler', ''].includes(String(raw.thumbnail))
                ? asString(raw.thumbnail)
                : null,
        media: parseMedia(raw),
        previewImages: parsePreviewImages(raw),
        gallery: parseGallery(raw),
        pollData: parsePoll(raw),
        totalAwardsReceived: asNumber(raw.total_awards_received),
        awards: parseAwards(raw),
        crosspostParentId: asString(raw.crosspost_parent),
        removedByCategory: asString(raw.removed_by_category),
        contestMode: asBoolean(raw.contest_mode),
        suggestedSort: asString(raw.suggested_sort),
        position: options.position ?? null,
        searchQuery: options.searchQuery ?? null,
        matchedKeyword: options.matchedKeyword ?? null,
        sourceUrl: options.sourceUrl ?? null,
        detectedType: options.detectedType ?? null,
        scrapedAt: new Date().toISOString(),
        raw: options.includeRaw ? raw : undefined,
    };
}

export function shouldIncludeNsfw(includeNsfw: boolean, raw: RawData): boolean {
    if (includeNsfw) return true;
    return !raw.over_18;
}

export function mapListingPosts(
    listing: { children?: Array<{ kind: string; data: RawData }> },
    featureType: FeatureType,
    options: {
        includeNsfw: boolean;
        includeRaw?: boolean;
        searchQuery?: string;
        matchedKeyword?: string;
        sourceUrl?: string;
        detectedType?: string;
        startPosition?: number;
    },
): PostRecord[] {
    const posts: PostRecord[] = [];
    let position = options.startPosition ?? 1;

    for (const child of listing.children ?? []) {
        if (child.kind !== 't3') continue;
        if (!shouldIncludeNsfw(options.includeNsfw, child.data)) continue;
        posts.push(
            parsePost(child.data, featureType, {
                includeRaw: options.includeRaw,
                position,
                searchQuery: options.searchQuery,
                matchedKeyword: options.matchedKeyword,
                sourceUrl: options.sourceUrl,
                detectedType: options.detectedType,
            }),
        );
        position += 1;
    }

    return posts;
}
