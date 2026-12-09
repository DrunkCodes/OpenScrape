import type { ActorInput, NormalizedInput, NormalizedSearchTask } from './types.js';

const MAX_ITEMS_CAP = 10_000;

function positiveInt(value: number | undefined, fallback: number, max = Number.MAX_SAFE_INTEGER): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
    return Math.min(Math.max(1, Math.floor(value)), max);
}

function arr(value: string[] | undefined): string[] {
    return Array.isArray(value) ? value.map((v) => String(v).trim()).filter(Boolean) : [];
}

function composeSearchQuery(keyword: string, title: string, company: string): string {
    const parts: string[] = [];
    const kw = keyword.trim();
    const tit = title.trim();
    const co = company.trim();

    if (kw) parts.push(kw);
    else if (tit) parts.push(tit);

    if (co && !parts.join(' ').toLowerCase().includes(co.toLowerCase())) {
        parts.push(co);
    }

    return parts.join(' ').trim();
}

function legacyKeywords(raw: ActorInput): string[] {
    const fromNew = arr(raw.jobKeywords);
    if (fromNew.length) return fromNew;

    if (Array.isArray(raw.searchTasks) && raw.searchTasks.length) {
        return raw.searchTasks
            .map((task) => (task?.query ?? '').trim())
            .filter(Boolean);
    }

    return arr(raw.queries);
}

function legacyLocation(raw: ActorInput): string {
    const loc = (raw.jobLocation ?? raw.location ?? '').trim();
    if (loc) return loc;

    const first = raw.searchTasks?.find((task) => (task?.location ?? '').trim());
    return (first?.location ?? 'United States').trim() || 'United States';
}

function legacyJobSearchEnabled(raw: ActorInput): boolean {
    if (raw.enableJobSearch === false) return false;
    if (raw.enableJobSearch === true) return true;
    return raw.enableSearch !== false;
}

function legacyGoogleCareersEnabled(raw: ActorInput): boolean {
    if (raw.enableGoogleCareers === true) return true;
    if (raw.enableGoogleCareers === false) return false;
    return raw.enableCareers === true;
}

function buildSearchTasks(
    rawInput: ActorInput,
    keywords: string[],
    location: string,
    title: string,
    company: string,
    defaultJobsPerQuery: number,
): NormalizedSearchTask[] {
    if (Array.isArray(rawInput.searchTasks) && rawInput.searchTasks.length && !rawInput.jobKeywords?.length) {
        return rawInput.searchTasks
            .map((task, index) => {
                const query = composeSearchQuery(task.query ?? '', title, company);
                if (!query) return null;
                const taskLocation = (task.location ?? location).trim();
                return {
                    taskIndex: index,
                    label: taskLocation ? `${query} | ${taskLocation}` : query,
                    query,
                    location: taskLocation,
                    jobsPerQuery: positiveInt(task.jobsPerQuery, defaultJobsPerQuery, 500),
                };
            })
            .filter((task): task is NormalizedSearchTask => task !== null)
            .map((task, index) => ({ ...task, taskIndex: index }));
    }

    const queries = keywords.length ? keywords : [composeSearchQuery('', title, company)].filter(Boolean);

    return queries.map((keyword, index) => {
        const query = composeSearchQuery(keyword, title, company);
        return {
            taskIndex: index,
            label: location ? `${query} | ${location}` : query,
            query,
            location,
            jobsPerQuery: defaultJobsPerQuery,
        };
    });
}

export function normalizeInput(rawInput: ActorInput): NormalizedInput {
    const jobsPerQuery = positiveInt(rawInput.jobsPerQuery, 25, 500);
    const jobTitle = (rawInput.jobTitle ?? '').trim();
    const jobCompany = (rawInput.jobCompany ?? '').trim();
    const jobLocation = legacyLocation(rawInput);
    const jobKeywords = legacyKeywords(rawInput);
    const searchTasks = buildSearchTasks(rawInput, jobKeywords, jobLocation, jobTitle, jobCompany, jobsPerQuery);

    return {
        enableJobSearch: legacyJobSearchEnabled(rawInput),
        enableGoogleCareers: legacyGoogleCareersEnabled(rawInput),
        jobKeywords,
        jobTitle,
        jobCompany,
        jobLocation,
        searchTasks,
        jobsPerQuery,
        maxPagesPerQuery: positiveInt(rawInput.maxPagesPerQuery, 10, 50),
        jobDatePosted: rawInput.jobDatePosted ?? 'any',
        jobTypes: Array.isArray(rawInput.jobTypes) ? rawInput.jobTypes : [],
        jobRemote: Array.isArray(rawInput.jobRemote) ? rawInput.jobRemote : [],
        radiusKm: typeof rawInput.radiusKm === 'number' && rawInput.radiusKm > 0 ? rawInput.radiusKm : null,
        language: (rawInput.language ?? 'en').trim() || 'en',
        country: (rawInput.country ?? 'us').trim().toLowerCase() || 'us',
        domain: (rawInput.domain ?? 'google.com').replace(/^https?:\/\//, '').trim() || 'google.com',
        maxItems: Math.min(positiveInt(rawInput.maxItems, 1000), MAX_ITEMS_CAP),
        includeRaw: rawInput.includeRaw === true,
        maxConcurrency: Math.min(positiveInt(rawInput.maxConcurrency, 1), 20),
        requestDelayMs: Math.max(0, Math.floor(rawInput.requestDelayMs ?? 2500)),
        webhookUrl: (rawInput.webhookUrl ?? '').trim(),
        webhookFormat: rawInput.webhookFormat === 'slack' ? 'slack' : 'json',
        uule: rawInput.uule?.trim() || undefined,
        uds: rawInput.uds?.trim() || undefined,
        chips: rawInput.chips?.trim() || undefined,
    };
}