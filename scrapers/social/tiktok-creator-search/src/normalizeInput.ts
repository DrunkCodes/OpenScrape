import type { ActorInput, AccountMode } from './types.js';

function uniq(list: string[]): string[] {
    const out: string[] = [];
    for (const x of list) {
        const t = x.trim();
        if (t && !out.includes(t)) out.push(t);
    }
    return out;
}

/**
 * Normalize creator-search input + legacy aliases into a single resolved shape.
 * Only creator features are honoured; everything else is forced off so the
 * lightweight runner never triggers video / hashtag / comment paths.
 */
export function normalizeInput(raw: ActorInput): ActorInput {
    const region = (raw.region ?? 'US').toString().toUpperCase();

    const accountUsernames = uniq([
        ...(raw.accountUsernames ?? []).map((u) => u.replace(/^@/, '')),
        ...(raw.usernames ?? []).map((u) => u.replace(/^@/, '')),
    ]);
    const accountUrls = (raw.accountUrls ?? []).map((u) => u.trim()).filter(Boolean);
    const accountKeywords = (raw.accountKeywords ?? [])
        .map((k) => k.trim())
        .filter(Boolean);

    // Determine which sections are active by toggles.
    // Keyword is the default (kwEnable defaults true).
    const kwEnable = raw.kwEnable !== false;
    const urlEnable = raw.urlEnable === true;

    const enableAccounts = kwEnable || urlEnable;

    // Primary mode: keyword wins if both sections enabled.
    const accountMode: AccountMode = kwEnable ? 'keyword' : 'url';

    // Pick enrichment settings from whichever section is active.
    const includeRecent = kwEnable
        ? raw.kwIncludeRecentVideos !== false
        : raw.urlIncludeRecentVideos !== false;
    const recentMax = kwEnable
        ? (raw.kwRecentVideosMax ?? 12)
        : (raw.urlRecentVideosMax ?? 12);
    const videoEngagement = kwEnable
        ? raw.kwVideoEngagement !== false
        : raw.urlVideoEngagement !== false;
    const videoAccountDetails = kwEnable
        ? raw.kwVideoAccountDetails === true
        : raw.urlVideoAccountDetails === true;
    const minPlays = kwEnable
        ? (raw.kwVideoMinPlays ?? 0)
        : (raw.urlVideoMinPlays ?? 0);
    const publishedWithin = (kwEnable
        ? raw.kwVideoPublishedWithin
        : raw.urlVideoPublishedWithin) ?? 'any';

    return {
        ...raw,
        region,

        // ── Creators ───────────────────────────────────────────────
        enableAccounts,
        accountMode,
        accountUsernames,
        accountUrls,
        accountKeywords,
        accountsPerKeyword: raw.accountsPerKeyword ?? 15,
        accountFetchRecentVideos: includeRecent,
        accountRecentVideosMax: recentMax,
        videoUserFetchEngagement: videoEngagement,
        videoUserFetchAccountDetails: videoAccountDetails,
        videoUserMinPlays: minPlays,
        videoUserPublishedWithin: publishedWithin,

        // ── Output & delivery ───────────────────────────────────────
        maxItems: raw.maxItems ?? 1_000_000,
        webhookUrl: (raw.webhookUrl ?? '').trim(),
        webhookFormat: raw.webhookFormat === 'slack' ? 'slack' : 'json',
        includeRaw: raw.includeRaw === true,

        // ── Everything else forced off (lightweight by design) ───────
        enableVideoKeyword: false,
        enableVideoUrl: false,
        enableVideoRelated: false,
        enableVideoUser: false,
        enableVideos: false,
        videoMode: 'keyword',
        enableTrends: false,
        trendsMode: 'discover',
        enableSuggestions: false,
        enableComments: false,
        enableScrapeByUrl: false,
        allowBrowserTokenHarvest: raw.allowBrowserTokenHarvest !== false,

        // Mirrors used by needsSignedSession / legacy modules
        usernames: uniq([...accountUsernames]),
        userMaxVideos: recentMax,
        enableUserProfile: enableAccounts,
        enableUserVideos: false,
        searchKeywords: accountKeywords,
    };
}
