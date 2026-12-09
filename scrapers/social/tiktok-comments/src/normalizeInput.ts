import type { ActorInput } from './types.js';

function uniq(list: string[]): string[] {
    const out: string[] = [];
    for (const x of list) {
        const t = x.trim();
        if (t && !out.includes(t)) out.push(t);
    }
    return out;
}

/** Normalize product input into the resolved shape the runner expects. */
export function normalizeInput(raw: ActorInput): ActorInput {
    const region = (raw.region ?? 'US').toString().toUpperCase();

    const keywordOn = raw.enableKeywordComments === true || (raw.enableComments === true && raw.enableUrlComments !== true);
    const urlOn = raw.enableUrlComments === true || (raw.enableComments === true && keywordOn === false);
    const anyOn = keywordOn || urlOn;

    const commentKeywords = keywordOn ? uniq((raw.commentKeywords ?? []).map((k) => k.trim())).filter(Boolean) : [];
    const commentVideoUrls = urlOn ? uniq((raw.commentVideoUrls ?? []).map((u) => u.trim())).filter(Boolean) : [];
    const commentVideoIds = urlOn ? uniq((raw.commentVideoIds ?? []).map((u) => u.trim())).filter(Boolean) : [];

    const enrichCommenters = raw.enrichKeywordCommenters === true || raw.enrichUrlCommenters === true;

    return {
        ...raw,
        region,

        enableComments: anyOn,
        enableKeywordComments: keywordOn,
        enableUrlComments: urlOn,

        commentKeywords,
        commentSearchMaxVideos: raw.commentSearchMaxVideos ?? 5,
        commentVideoUrls,
        commentVideoIds,
        commentsMaxResults: raw.commentsMaxResults ?? 30,
        commentMinDiggs: raw.commentMinDiggs ?? 0,

        enrichCommenters,
        enrichKeywordCommenters: raw.enrichKeywordCommenters === true,
        enrichUrlCommenters: raw.enrichUrlCommenters === true,
        enrichMaxProfiles: raw.enrichMaxProfiles ?? 200,

        allowBrowserTokenHarvest: raw.allowBrowserTokenHarvest !== false,

        maxItems: raw.maxItems ?? 1_000_000,
        webhookUrl: (raw.webhookUrl ?? '').trim(),
        webhookFormat: raw.webhookFormat === 'slack' ? 'slack' : 'json',
        includeRaw: raw.includeRaw === true,
    };
}