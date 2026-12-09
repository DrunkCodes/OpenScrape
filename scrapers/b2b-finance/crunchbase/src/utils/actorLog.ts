export const LogMessages = {
    requestRetry: 'Busy — retrying shortly…',
    storyRead: (title: string, found: number) =>
        `${found} compan${found === 1 ? 'y' : 'ies'} from "${title.slice(0, 70)}".`,
    storySkipped: 'A story could not be read — skipped.',
    sourcesFound: (count: number) => `Found ${count} recent stories to read.`,
    latestFeedRead: (count: number) => `Latest funding news read (${count} stories).`,
    latestPageRead: (count: number) => `Latest stories found on the news page (${count}).`,
    keywordSearchDone: (term: string, count: number) => `Search for "${term}" found ${count} stories.`,
    leadDetailsStart: (count: number) => `Looking up contact details for ${count} companies…`,
    leadDetailsDone: () => 'Contact details added where available.',
    leadDetailsFailed: 'Contact lookup could not run this time — companies were saved without them.',
} as const;
