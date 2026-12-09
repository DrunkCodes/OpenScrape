/** High-level, user-facing log messages (no implementation details). */
export const LogMessages = {
    retry: 'Temporary issue — retrying…',
    marketStart: (label: string) => `Collecting ${label}…`,
    marketProgress: (label: string, count: number, target?: number) =>
        target !== undefined && Number.isFinite(target) && target > 0
            ? `${label}: ${count} of ${target} collected`
            : `${label}: ${count} collected`,
    marketComplete: (label: string, count: number) => `${label}: ${count} finished`,
    marketEmpty: (label: string) =>
        `Nothing came back for ${label} — re-run the Actor, or check the market name and try a different one.`,
    timeLimitReached:
        'The run is close to its time limit — finishing with the results collected so far. ' +
        'Re-run or raise the timeout to collect more.',
    retryingFailed: (count: number) =>
        count === 1 ? 'Retrying one business that did not load…' : `Retrying ${count} businesses that did not load…`,
    placeFailed: 'A business could not be loaded — skipping it',
    placeSaved: (name: string) => `Saved: ${name}`,
    reviewsLoaded: (name: string, count: number) => `Reviews saved for ${name}: ${count}`,
    reviewsEmpty: (name: string) => `No reviews available for ${name}`,
    emailFailed: 'Contact discovery failed for one business',
} as const;
