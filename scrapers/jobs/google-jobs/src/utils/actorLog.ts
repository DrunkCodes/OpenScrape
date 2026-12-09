export const LogMessages = {
    requestRetry: 'Temporarily busy — retrying…',
    sessionRetry: 'Refreshing session — retrying…',
    searchStart: 'Loading job search results…',
    searchPage: (page: number) => `Loading page ${page}…`,
    searchReady: 'Job listings collected',
    firstJobSaved: (title: string) => `First result saved: "${title}" — more streaming to dataset…`,
    searchComplete: (label: string, found: number, target: number) =>
        `Search "${label}": saved ${found} job(s) (target ${target})`,
    careersStart: 'Loading Google Careers results…',
    careersComplete: (label: string, found: number, target: number) =>
        `Google Careers "${label}": saved ${found} job(s) (target ${target})`,
    pageEmpty: (page: number) => `Page ${page} has no new jobs — stopping`,
    jobDetailFailed: (id: string) => `Could not load full details for job ${id} — saving summary data`,
    streamingOutput: 'Results stream to your dataset in real time as each job is found.',
    webhookEnabled: 'Webhook enabled — each record is saved to the dataset and also sent to your URL.',
    runStart: (keywords: number, location: string) =>
        `Starting Google Jobs search: ${keywords} keyword(s) in "${location}"`,
    careersRunStart: (keywords: number) =>
        `Starting Google Careers: ${keywords} keyword(s)`,
    noResults: 'No jobs found. Try different keywords, location, or enable Google Careers.',
    spendingLimitReached: 'Maximum cost per run reached — saving collected results and finishing.',
};