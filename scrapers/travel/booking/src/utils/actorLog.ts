/** High-level, user-facing log messages (no implementation details). */
export const LogMessages = {
    retry: 'Temporary issue — retrying…',
    runPlan: (destinations: number, parallel: number) =>
        `Run plan: ${destinations} destination${destinations === 1 ? '' : 's'}, up to ${parallel} processed in parallel`,
    destinationStart: (label: string) => `Collecting properties for ${label}…`,
    destinationProgress: (label: string, count: number) => `${label}: ${count} collected`,
    destinationComplete: (label: string, count: number) => `${label}: ${count} finished`,
    unresolved: (label: string) =>
        `Could not resolve "${label}" as a city or country. Try a well-known city, a country name, or paste its destination link.`,
    unavailable:
        'A destination could not be loaded right now — skipping it and continuing with the rest of the run.',
    saved: (name: string) => `Saved: ${name}`,
    marketBreakdownEmpty: 'No destination breakdown was available for this input.',
} as const;
