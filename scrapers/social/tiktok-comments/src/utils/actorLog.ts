/** User-facing log strings — product language only (no collection internals). */

export const LogMessages = {
    featuresEnabled: (features: string[]) => `Enabled: ${features.join(', ')}`,
    region: (region: string) => `Region: ${region}`,
    webhookOn: (format: string) =>
        `Webhook enabled (${format}) — each record is saved to the dataset and also sent to your URL.`,
    parallelMode: (n: number) =>
        `Parallel mode: up to ${n} concurrent workers (keywords, details, enrichment)`,
    sessionPreparing: 'Preparing…',
    sessionReady: 'Ready',
    sessionRetry: 'Refreshing…',
    spendingLimitReached:
        'Spending limit reached for this run — stopping further collection.',
    spendingLimitExit: 'Spending limit for this run reached — finished gracefully.',
    runComplete: (n: number) => `Run complete — ${n} record(s) saved`,

    suggestionsStart: (q: string) => `Search Suggestions: "${q}"`,
    suggestionsDone: (n: number) => `Search Suggestions saved ${n} record(s)`,
    suggestionsSkip: 'Search Suggestions is on but no keywords were provided — skipped',

    searchVideosStart: (q: string, target: number) => `Videos: "${q}" (target ${target})`,
    searchVideosDone: (n: number) => `Videos saved ${n} record(s)`,
    searchVideosSkip: 'Videos is on but no keywords were provided — skipped',
    searchVideosFound: (n: number, q: string) => `Found ${n} video(s) for "${q}"`,
    searchVideosEmpty: (q: string) => `No videos found for "${q}"`,

    discoverStart: 'Discover: loading trending hashtags and sounds',
    discoverHydrate: (n: number) => `Discover: enriching ${n} hashtag(s)`,
    discoverDone: (h: number, s: number) => `Discover saved ${h} hashtag(s), ${s} sound(s)`,

    videoDetailsStart: (id: string) => `Video Details: ${id}`,
    videoDetailsSkip: 'Video Details is on but no video URLs/IDs were provided — skipped',
    videoDetailsDone: (n: number) => `Video Details saved ${n} video(s)`,
    videoDetailsMissing: (id: string) => `No data found for video ${id}`,

    relatedStart: (id: string) => `Related Videos: ${id}`,
    relatedSkip: 'Related Videos is on but no source video was provided — skipped',
    relatedDone: (n: number) => `Related Videos saved ${n} video(s)`,
    relatedEmpty: (id: string) => `No related videos for ${id}`,
    relatedUnavailable: 'Related Videos is unavailable for this run configuration — skipped',

    userProfileStart: (user: string) => `Creator: @${user}`,
    userProfileSkip:
        'Search or discover creators is on but no usernames, URLs, or keywords were provided — skipped',
    userProfileDone: (n: number) => `Creators saved ${n} profile(s)`,
    userProfileMissing: (user: string) => `Profile not found: @${user}`,
    userProfileSearch: (kw: string, max: number) => `Creator search: "${kw}" (max ${max})`,
    userProfileSearchHits: (n: number, kw: string) => `Creator search "${kw}": ${n} match(es)`,
    userProfileHydrate: (n: number) => `Creators: loading ${n} profile(s)`,

    userVideosStart: (user: string, max: number) => `Creator Videos: @${user} (max ${max})`,
    userVideosSkip: 'Creator Videos is on but no usernames were provided — skipped',
    userVideosDone: (n: number) => `Creator Videos saved ${n} video(s)`,
    userVideosFound: (user: string, n: number) => `@${user}: saved ${n} video(s)`,
    userVideosEmpty: (user: string) => `No videos found for @${user}`,

    hashtagStart: (tag: string) => `Hashtag: #${tag}`,
    hashtagSkip: 'Hashtags is on but no hashtags were provided — skipped',
    hashtagDone: (n: number) => `Hashtags saved ${n} record(s)`,
    hashtagVideos: (tag: string, n: number) => `#${tag}: ${n} video(s)`,
    hashtagVideosUnavailable: (tag: string) => `#${tag}: videos unavailable — hashtag info only`,

    commentsStart: (id: string, max: number) => `Comments: video ${id} (max ${max})`,
    commentsSkip: 'Comments is on but no video targets were provided — skipped',
    commentsSkipFromRun:
        'Comments is on with “from run videos”, but no videos were collected earlier and no comment URLs were set — skipped',
    commentsDone: (n: number) => `Comments saved ${n} comment(s)`,
    commentsEmpty: (id: string) => `No comments available for video ${id}`,
    commentsTargets: (explicit: number, fromRun: number, cap: number) =>
        `Comments targets: ${explicit} explicit + ${fromRun} from this run (cap ${cap})`,

    scrapeStart: (url: string) => `Scrape By URL: ${url}`,
    scrapeSkip: 'Scrape By URL is on but no URLs were provided — skipped',
    scrapeUnknown: (url: string) => `Unsupported TikTok URL: ${url}`,
    scrapeDone: (n: number) => `Scrape By URL saved ${n} record(s)`,

    enrichStart: (n: number) => `Commenter enrichment: loading ${n} profile(s)`,
    enrichSkip:
        'Commenter enrichment is on but no commenter usernames were collected — skipped',
    enrichDone: (n: number) => `Commenter profiles saved ${n} profile(s)`,
    enrichMissing: (user: string) => `Profile not found: @${user}`,

    enrichmentDone: (engOk: number, total: number, accOk?: number) =>
        `Enrichment: engagement ${engOk}/${total}` +
        (accOk != null ? `, accounts ${accOk}/${total}` : ''),

    webhookFailed: 'Webhook delivery failed for one record (dataset write still succeeded)',
} as const;
