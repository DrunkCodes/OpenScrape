import * as cheerio from 'cheerio';
import type { PostComment, PostRecord } from '../types.js';
import { cleanText, nowISO, toInt } from '../utils/fields.js';
import { extractJsonLd, findByType } from '../utils/jsonld.js';

function asArray<T = unknown>(value: unknown): T[] {
    if (Array.isArray(value)) return value as T[];
    if (value === undefined || value === null) return [];
    return [value as T];
}

function readInteraction(post: Record<string, unknown>): { likes: number | null; comments: number | null; shares: number | null } {
    const stats = asArray<Record<string, unknown>>(post['interactionStatistic']);
    let likes: number | null = null;
    let comments: number | null = null;
    let shares: number | null = null;
    for (const stat of stats) {
        const type = String(
            (stat['interactionType'] as Record<string, unknown>)?.['@type'] ?? stat['interactionType'] ?? '',
        ).toLowerCase();
        const count = toInt(stat['userInteractionCount']);
        if (type.includes('like') || type.includes('react')) likes = count;
        else if (type.includes('comment')) comments = count;
        else if (type.includes('share')) shares = count;
    }
    return { likes, comments, shares };
}

/** Extract the top comments embedded in a post's JSON-LD `comment` array. */
export function extractComments(post: Record<string, unknown>): PostComment[] {
    const raw = asArray<Record<string, unknown>>(post['comment']);
    const out: PostComment[] = [];
    for (const c of raw) {
        const author = c['author'] as Record<string, unknown> | undefined;
        const like = asArray<Record<string, unknown>>(c['interactionStatistic'])[0];
        out.push({
            author: cleanText(String(author?.['name'] ?? '')),
            authorUrl: author?.['url'] ? String(author['url']) : null,
            text: cleanText(String(c['text'] ?? '')),
            likes: like ? toInt(like['userInteractionCount']) : null,
        });
    }
    return out;
}

/** Parse a public post page (no auth) via its JSON-LD posting block. */
export function parsePublicPost(
    html: string,
    postUrl: string,
    options: { includeRaw?: boolean; sourceProfile?: string | null; includeComments?: boolean; searchQuery?: string | null } = {},
): PostRecord | null {
    const $ = cheerio.load(html);
    const blocks = extractJsonLd($);
    const post = findByType(blocks, 'DiscussionForumPosting', 'SocialMediaPosting', 'Article');
    if (!post) return null;

    const author = post['author'] as Record<string, unknown> | undefined;
    const { likes, comments, shares } = readInteraction(post);
    const dateCreated = post['datePublished'] ?? post['dateCreated'];
    const shared = post['sharedContent'] as Record<string, unknown> | undefined;
    const urn = /urn:li:activity:(\d+)/.exec(String(post['@id'] ?? postUrl))?.[0]
        ?? /urn:li:activity:(\d+)/.exec(postUrl)?.[0]
        ?? null;

    return {
        featureType: 'post',
        urn,
        postUrl,
        authorName: cleanText(String(author?.['name'] ?? '')),
        authorHeadline: cleanText(String(author?.['jobTitle'] ?? author?.['description'] ?? '')),
        authorUrl: author?.['url'] ? String(author['url']) : null,
        authorType: cleanText(String(author?.['@type'] ?? '')),
        text: cleanText(String(post['articleBody'] ?? post['text'] ?? post['headline'] ?? '')),
        createdAtISO: dateCreated ? new Date(String(dateCreated)).toISOString() : null,
        numLikes: likes,
        numComments: comments ?? toInt(post['commentCount']),
        numShares: shares,
        numReactions: likes,
        mediaType: post['image'] ? 'image' : post['video'] ? 'video' : null,
        mediaUrls: extractMedia(post),
        articleTitle: cleanText(String(post['headline'] ?? '')),
        articleUrl: post['@type'] === 'Article' ? postUrl : null,
        sharedContentUrl: shared ? cleanText(String(shared['url'] ?? shared['@id'] ?? '')) : null,
        comments: options.includeComments === false ? [] : extractComments(post),
        sourceProfile: options.sourceProfile ?? null,
        searchQuery: options.searchQuery ?? null,
        scrapedAt: nowISO(),
        raw: options.includeRaw ? post : undefined,
    };
}

function extractMedia(post: Record<string, unknown>): string[] {
    const urls: string[] = [];
    const image = post['image'];
    if (typeof image === 'string') urls.push(image);
    else if (Array.isArray(image)) urls.push(...image.map((i) => (typeof i === 'string' ? i : String((i as Record<string, unknown>)?.['url'] ?? ''))).filter(Boolean));
    else if (image && typeof image === 'object') {
        const u = (image as Record<string, unknown>)['url'] ?? (image as Record<string, unknown>)['contentUrl'];
        if (u) urls.push(String(u));
    }
    return urls;
}

/** Parse a Voyager feed update element into a PostRecord (best-effort, defensive). */
export function parseVoyagerPost(
    element: Record<string, unknown>,
    options: { includeRaw?: boolean; sourceProfile?: string | null } = {},
): PostRecord | null {
    const commentary = element['commentary'] as Record<string, unknown> | undefined;
    const text = commentary
        ? cleanText(String((commentary['text'] as Record<string, unknown>)?.['text'] ?? commentary['text'] ?? ''))
        : null;
    const social = element['socialDetail'] as Record<string, unknown> | undefined
        ?? element['*socialDetail'] as Record<string, unknown> | undefined;
    const counts = social?.['totalSocialActivityCounts'] as Record<string, unknown> | undefined;
    const actor = element['actor'] as Record<string, unknown> | undefined;
    const urn = String(element['entityUrn'] ?? element['updateMetadata'] ?? '');
    const activityId = /urn:li:activity:(\d+)/.exec(urn)?.[1] ?? /(\d{15,25})/.exec(urn)?.[1] ?? null;

    if (!text && !activityId) return null;

    return {
        featureType: 'post',
        urn: urn || null,
        postUrl: activityId ? `https://www.linkedin.com/feed/update/urn:li:activity:${activityId}/` : null,
        authorName: cleanText(String((actor?.['name'] as Record<string, unknown>)?.['text'] ?? actor?.['name'] ?? '')),
        authorHeadline: cleanText(String((actor?.['description'] as Record<string, unknown>)?.['text'] ?? '')),
        authorUrl: null,
        authorType: cleanText(String(actor?.['*miniProfile'] ? 'Person' : actor?.['*miniCompany'] ? 'Organization' : '')),
        text,
        createdAtISO: null,
        numLikes: toInt(counts?.['numLikes'] ?? counts?.['reactionTypeCounts']),
        numComments: toInt(counts?.['numComments']),
        numShares: toInt(counts?.['numShares']),
        numReactions: toInt(counts?.['numLikes']),
        mediaType: null,
        mediaUrls: [],
        articleTitle: null,
        articleUrl: null,
        sharedContentUrl: null,
        comments: [],
        sourceProfile: options.sourceProfile ?? null,
        scrapedAt: nowISO(),
        raw: options.includeRaw ? element : undefined,
    };
}

/** Harvest activity IDs (post references) from a public profile/company HTML page — keyless. */
export function harvestActivityIds(html: string): string[] {
    const ids = new Set<string>();
    for (const m of html.matchAll(/urn:li:activity:(\d{15,25})/g)) ids.add(m[1]);
    for (const m of html.matchAll(/activity[-:](\d{15,25})/g)) ids.add(m[1]);
    return [...ids];
}
