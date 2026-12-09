import type { ActorInput, AccountMode, TrendsMode, VideoMode } from './types.js';

function uniq(list: string[]): string[] {
    const out: string[] = [];
    for (const x of list) {
        const t = x.trim();
        if (t && !out.includes(t)) out.push(t);
    }
    return out;
}

function anyDefined(...vals: unknown[]): boolean {
    return vals.some((v) => v !== undefined);
}

/**
 * Normalize product input + legacy aliases into a single resolved shape.
 * Maps-style video toggles: enableVideoKeyword | enableVideoUrl | enableVideoRelated | enableVideoUser.
 */
export function normalizeInput(raw: ActorInput): ActorInput {
    const region = (raw.region ?? 'US').toString().toUpperCase();

    const videoKeywords = uniq([
        ...(raw.videoKeywords ?? []),
        ...(raw.searchKeywords ?? []),
        ...(raw.searchKeyword ? [raw.searchKeyword] : []),
    ]);

    // ── Videos: Maps-style split ───────────────────────────────────
    const hasSplitVideoFlags = anyDefined(
        raw.enableVideoKeyword,
        raw.enableVideoUrl,
        raw.enableVideoRelated,
        raw.enableVideoUser,
    );

    let enableVideoKeyword: boolean;
    let enableVideoUrl: boolean;
    let enableVideoRelated: boolean;
    let enableVideoUser: boolean;

    if (hasSplitVideoFlags) {
        enableVideoKeyword = raw.enableVideoKeyword === true;
        enableVideoUrl = raw.enableVideoUrl === true;
        enableVideoRelated = raw.enableVideoRelated === true;
        enableVideoUser = raw.enableVideoUser === true;
    } else if (raw.enableVideos !== undefined || raw.videoMode) {
        // Legacy single Videos toggle + mode
        const videosOn = raw.enableVideos === true;
        const mode: VideoMode = raw.videoMode ?? 'keyword';
        enableVideoKeyword = videosOn && (mode === 'keyword' || mode === 'all');
        enableVideoUrl = videosOn && (mode === 'url' || mode === 'all');
        enableVideoRelated = videosOn && (mode === 'related' || mode === 'all');
        enableVideoUser = videosOn && (mode === 'user' || mode === 'all');
    } else {
        // Very old aliases, or first-run default (keyword ON for Start)
        enableVideoKeyword =
            raw.enableVideoSearch === true ||
            // Default happy path when no product flags at all
            (!anyDefined(
                raw.enableVideoSearch,
                raw.enableVideoDetails,
                raw.enableRelatedVideos,
                raw.enableUserVideos,
                raw.enableAccounts,
                raw.enableTrends,
                raw.enableSuggestions,
                raw.enableComments,
                raw.enableScrapeByUrl,
            ) &&
                raw.enableVideoSearch !== false);
        enableVideoUrl = raw.enableVideoDetails === true;
        enableVideoRelated = raw.enableRelatedVideos === true;
        enableVideoUser = raw.enableUserVideos === true;

        // If only other features are set, don't force keyword ON
        if (
            anyDefined(
                raw.enableAccounts,
                raw.enableTrends,
                raw.enableSuggestions,
                raw.enableComments,
                raw.enableScrapeByUrl,
            ) &&
            raw.enableVideoSearch === undefined &&
            raw.enableVideos === undefined
        ) {
            enableVideoKeyword = false;
        }
    }

    // Prefer Apify prefill: if nothing video-related and no other feature, keyword on
    const anyOtherFeature =
        raw.enableAccounts === true ||
        raw.enableTrends === true ||
        raw.enableSuggestions === true ||
        raw.enableComments === true ||
        raw.enableScrapeByUrl === true ||
        raw.enableUserProfile === true ||
        raw.enableDiscover === true ||
        raw.enableHashtag === true;

    if (
        !hasSplitVideoFlags &&
        raw.enableVideos === undefined &&
        raw.videoMode === undefined &&
        raw.enableVideoSearch === undefined &&
        !anyOtherFeature
    ) {
        // Console Start with defaults → keyword videos
        enableVideoKeyword = raw.enableVideoKeyword !== false;
    }

    const videosOn =
        enableVideoKeyword || enableVideoUrl || enableVideoRelated || enableVideoUser;

    let videoMode: VideoMode = 'keyword';
    const modes: VideoMode[] = [];
    if (enableVideoKeyword) modes.push('keyword');
    if (enableVideoUrl) modes.push('url');
    if (enableVideoRelated) modes.push('related');
    if (enableVideoUser) modes.push('user');
    if (modes.length > 1) videoMode = 'all';
    else if (modes.length === 1) videoMode = modes[0];
    else videoMode = raw.videoMode ?? 'keyword';

    const videoUsernames = uniq([
        ...(raw.videoUsernames ?? []).map((u) => u.replace(/^@/, '')),
        ...((enableVideoUser ? raw.usernames : []) ?? []).map((u) => u.replace(/^@/, '')),
    ]);

    // ── Accounts ───────────────────────────────────────────────────
    const enableAccounts =
        raw.enableAccounts === true || raw.enableUserProfile === true;

    const accountMode: AccountMode = raw.accountMode ?? 'url';
    const accountUsernames = uniq([
        ...(raw.accountUsernames ?? []).map((u) => u.replace(/^@/, '')),
        ...(raw.usernames ?? []).map((u) => u.replace(/^@/, '')),
    ]);

    // ── Trends ─────────────────────────────────────────────────────
    const enableTrends =
        raw.enableTrends === true || raw.enableDiscover === true || raw.enableHashtag === true;

    let trendsMode: TrendsMode = raw.trendsMode ?? 'discover';
    if (!raw.trendsMode) {
        if (raw.enableHashtag && !raw.enableDiscover) trendsMode = 'hashtag';
        else if (raw.enableDiscover && !raw.enableHashtag) trendsMode = 'discover';
        else if (raw.enableDiscover && raw.enableHashtag) trendsMode = 'all';
    }

    // ── Suggestions ────────────────────────────────────────────────
    const usingNewProductFlags =
        hasSplitVideoFlags ||
        raw.enableVideos !== undefined ||
        raw.enableAccounts !== undefined ||
        raw.enableTrends !== undefined ||
        raw.enableSuggestions !== undefined;

    const suggestionsOn = usingNewProductFlags
        ? raw.enableSuggestions === true
        : raw.enableSearchSuggestions !== false;

    const suggestionKeywords = uniq([
        ...(raw.suggestionKeywords ?? []),
        ...videoKeywords,
        ...(raw.searchKeywords ?? []),
    ]);

    return {
        ...raw,
        region,

        enableVideoKeyword,
        enableVideoUrl,
        enableVideoRelated,
        enableVideoUser,
        enableVideos: videosOn,
        videoMode,
        videoKeywords,
        videoMaxResults: raw.videoMaxResults ?? raw.searchMaxResults ?? 20,
        videoUrls: raw.videoUrls ?? [],
        videoIds: raw.videoIds ?? [],
        relatedVideoUrls: raw.relatedVideoUrls ?? [],
        relatedVideoIds: raw.relatedVideoIds ?? [],
        relatedMaxResults: raw.relatedMaxResults ?? 16,
        videoUsernames,
        videoUserMaxResults: raw.videoUserMaxResults ?? raw.userMaxVideos ?? 20,

        // Per-path enrichment (fall back to legacy global flags)
        videoKeywordFetchEngagement:
            raw.videoKeywordFetchEngagement !== false &&
            raw.videoFetchEngagement !== false &&
            raw.searchFetchEngagement !== false,
        videoKeywordFetchAccountDetails:
            raw.videoKeywordFetchAccountDetails === true ||
            raw.videoFetchAccountDetails === true ||
            raw.searchFetchAccountDetails === true,
        videoKeywordMinPlays: raw.videoKeywordMinPlays ?? raw.videoMinPlays ?? 0,
        videoKeywordPublishedWithin:
            raw.videoKeywordPublishedWithin ?? raw.videoPublishedWithin ?? 'any',
        videoUrlFetchEngagement:
            raw.videoUrlFetchEngagement !== false && raw.videoFetchEngagement !== false,
        videoUrlFetchAccountDetails:
            raw.videoUrlFetchAccountDetails === true || raw.videoFetchAccountDetails === true,
        videoRelatedFetchEngagement:
            raw.videoRelatedFetchEngagement !== false && raw.videoFetchEngagement !== false,
        videoRelatedFetchAccountDetails:
            raw.videoRelatedFetchAccountDetails === true || raw.videoFetchAccountDetails === true,
        videoUserFetchEngagement:
            raw.videoUserFetchEngagement !== false && raw.videoFetchEngagement !== false,
        videoUserFetchAccountDetails:
            raw.videoUserFetchAccountDetails === true || raw.videoFetchAccountDetails === true,
        videoUserMinPlays: raw.videoUserMinPlays ?? raw.videoMinPlays ?? 0,
        videoUserPublishedWithin:
            raw.videoUserPublishedWithin ?? raw.videoPublishedWithin ?? 'any',
        // Legacy globals kept for older inputs / hashtag videos
        videoFetchEngagement:
            raw.videoFetchEngagement !== false && raw.searchFetchEngagement !== false,
        videoFetchAccountDetails:
            raw.videoFetchAccountDetails === true || raw.searchFetchAccountDetails === true,
        videoIncludeComments: raw.videoIncludeComments === true,
        videoCommentsMax: raw.videoCommentsMax ?? 20,
        videoMinPlays: raw.videoMinPlays ?? 0,
        videoPublishedWithin: raw.videoPublishedWithin ?? 'any',
        tryClassicSearchApi: raw.tryClassicSearchApi === true,

        enableAccounts,
        accountMode,
        accountUsernames,
        accountUrls: raw.accountUrls ?? [],
        accountKeywords: (raw.accountKeywords ?? []).map((k) => k.trim()).filter(Boolean),
        accountsPerKeyword: raw.accountsPerKeyword ?? 15,
        accountFetchRecentVideos: raw.accountFetchRecentVideos === true,
        accountRecentVideosMax: raw.accountRecentVideosMax ?? 12,

        enableTrends,
        trendsMode,
        hashtags: (raw.hashtags ?? []).map((h) => h.trim().replace(/^#/, '')).filter(Boolean),
        hashtagMaxVideos: raw.hashtagMaxVideos ?? 20,
        hashtagFetchVideos: raw.hashtagFetchVideos !== false,
        discoverMaxHashtags: raw.discoverMaxHashtags ?? 40,
        discoverMaxSounds: raw.discoverMaxSounds ?? 20,
        discoverHydrateDetails: raw.discoverHydrateDetails !== false,

        enableSuggestions: suggestionsOn,
        suggestionKeywords,
        suggestionsMaxResults: raw.suggestionsMaxResults ?? 15,

        enableComments: raw.enableComments === true || raw.videoIncludeComments === true,
        commentKeywords: (raw.commentKeywords ?? []).map((k) => k.trim()).filter(Boolean),
        commentSearchMaxVideos: raw.commentSearchMaxVideos ?? 5,
        commentVideoUrls: raw.commentVideoUrls ?? [],
        commentVideoIds: raw.commentVideoIds ?? [],
        commentsMaxResults: raw.commentsMaxResults ?? raw.videoCommentsMax ?? 30,
        commentMinDiggs: raw.commentMinDiggs ?? 0,
        commentsFromSearchResults:
            raw.commentsFromSearchResults === true || raw.videoIncludeComments === true,
        commentsFromSearchMaxVideos: raw.commentsFromSearchMaxVideos ?? 10,

        enableScrapeByUrl: raw.enableScrapeByUrl === true,
        scrapeUrls: raw.scrapeUrls ?? [],

        allowBrowserTokenHarvest: raw.allowBrowserTokenHarvest !== false,

        // No UI cap — feature-level limits control volume. Optional API override still accepted.
        maxItems: raw.maxItems ?? 1_000_000,
        webhookUrl: (raw.webhookUrl ?? '').trim(),
        webhookFormat: raw.webhookFormat === 'slack' ? 'slack' : 'json',
        includeRaw: raw.includeRaw === true,

        // Legacy mirrors for older modules / needsSignedSession
        enableSearchSuggestions: suggestionsOn,
        enableVideoSearch: enableVideoKeyword,
        enableVideoDetails: enableVideoUrl,
        enableRelatedVideos: enableVideoRelated,
        enableUserVideos: enableVideoUser,
        enableUserProfile: enableAccounts,
        enableDiscover:
            enableTrends && (trendsMode === 'discover' || trendsMode === 'all'),
        enableHashtag: enableTrends && (trendsMode === 'hashtag' || trendsMode === 'all'),
        searchKeywords: videoKeywords,
        searchMaxResults: raw.videoMaxResults ?? raw.searchMaxResults ?? 20,
        searchFetchEngagement:
            raw.videoFetchEngagement !== false && raw.searchFetchEngagement !== false,
        searchFetchAccountDetails:
            raw.videoFetchAccountDetails === true || raw.searchFetchAccountDetails === true,
        usernames: uniq([...accountUsernames, ...videoUsernames]),
        userMaxVideos: raw.videoUserMaxResults ?? raw.userMaxVideos ?? 20,
    };
}
