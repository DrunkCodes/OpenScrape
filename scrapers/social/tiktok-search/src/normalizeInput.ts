import type { ActorInput } from './types.js';

function uniq(list: string[]): string[] {
    const out: string[] = [];
    for (const x of list) {
        const t = x.trim();
        if (t && !out.includes(t)) out.push(t);
    }
    return out;
}

/**
 * Normalize the Search Scraper input into the resolved shape the engine expects.
 * Focused on keyword + hashtag video search (the part we reuse from the hub).
 */
export function normalizeInput(raw: ActorInput): ActorInput {
    const region = (raw.region ?? 'US').toString().toUpperCase();

    const videoKeywords = uniq([
        ...(raw.videoKeywords ?? []),
        ...(raw.searchKeywords ?? []),
        ...(raw.searchKeyword ? [raw.searchKeyword] : []),
    ]);

    const enableVideoKeyword =
        raw.enableVideoKeyword !== false &&
        raw.enableVideoSearch !== false &&
        raw.enableKeywordSearch !== false;

    const hashtags = (raw.hashtags ?? [])
        .map((h) => h.trim().replace(/^#/, ''))
        .filter(Boolean);

    const enableHashtag =
        raw.enableHashtag === true ||
        raw.enableHashtagSearch === true ||
        raw.enableTrends === true;

    return {
        ...raw,
        region,

        // ── Keyword videos ──
        enableVideoKeyword,
        videoKeywords,
        videoMaxResults:
            raw.videoMaxResults ?? raw.searchMaxResults ?? raw.maxResultsPerKeyword ?? 20,
        videoKeywordFetchEngagement:
            raw.videoKeywordFetchEngagement !== false &&
            raw.fetchEngagement !== false &&
            raw.searchFetchEngagement !== false,
        videoKeywordFetchAccountDetails:
            raw.videoKeywordFetchAccountDetails === true ||
            raw.fetchAccountDetails === true ||
            raw.searchFetchAccountDetails === true,
        videoKeywordMinPlays:
            raw.videoKeywordMinPlays ?? raw.videoMinPlays ?? raw.minPlays ?? 0,
        videoKeywordPublishedWithin:
            raw.videoKeywordPublishedWithin ??
            raw.videoPublishedWithin ??
            raw.publishedWithin ??
            'any',
        tryClassicSearchApi: raw.tryClassicSearchApi === true,

        // ── Hashtag videos ──
        hashtags,
        hashtagFetchVideos:
            raw.hashtagFetchVideos !== false && raw.fetchHashtagVideos !== false,
        hashtagMaxVideos: raw.hashtagMaxVideos ?? raw.maxResultsPerHashtag ?? 20,
        hashtagFetchEngagement: raw.hashtagFetchEngagement !== false,
        hashtagFetchAccountDetails: raw.hashtagFetchAccountDetails === true,
        enableHashtag,
        enableTrends: enableHashtag,
        trendsMode: enableHashtag ? 'hashtag' : 'discover',

        // ── Global ──
        includeRaw: raw.includeRaw === true,
        maxItems: raw.maxItems ?? 1_000_000,
        webhookUrl: (raw.webhookUrl ?? '').trim(),
        webhookFormat: raw.webhookFormat === 'slack' ? 'slack' : 'json',
        // The signed session (Chromium XHR) is the working channel for video search
        allowBrowserTokenHarvest: raw.allowBrowserTokenHarvest !== false,

        // Legacy mirrors consumed by needsSignedSession / features
        enableVideoSearch: enableVideoKeyword,
        searchKeywords: videoKeywords,
        searchMaxResults: raw.videoMaxResults ?? raw.searchMaxResults ?? 20,
    };
}
