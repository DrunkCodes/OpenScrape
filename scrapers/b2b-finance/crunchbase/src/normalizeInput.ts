import type { ActorInput, NormalizedInput } from './types.js';

function clamp(value: number, min: number, max: number): number {
    return Math.min(Math.max(value, min), max);
}

function positiveInt(value: number | undefined, fallback: number): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
    return Math.max(1, Math.floor(value));
}

function arr<T>(value: T[] | undefined): T[] {
    return Array.isArray(value)
        ? value.filter((v) => v !== null && v !== undefined && String(v).trim() !== '')
        : [];
}

export function normalizeInput(rawInput: ActorInput): NormalizedInput {
    const enableRecentlyFunded = rawInput.enableRecentlyFunded !== false;
    const enableStartupNews = rawInput.enableStartupNews === true;
    const enableSearch = rawInput.enableSearch === true;
    const enableBackedBy = rawInput.enableBackedBy === true;
    const enableCompanyResearch = rawInput.enableCompanyResearch === true;
    const keywords = arr(rawInput.keywords);
    const investors = arr(rawInput.investors);
    const companies = arr(rawInput.companies);

    const maxRecentlyFunded = clamp(positiveInt(rawInput.maxRecentlyFunded ?? 10, 10), 1, 10_000);
    const maxPerKeyword = clamp(positiveInt(rawInput.maxPerKeyword ?? 10, 10), 1, 10_000);
    const maxPerInvestor = clamp(positiveInt(rawInput.maxPerInvestor ?? 10, 10), 1, 10_000);
    const maxPerCompany = clamp(positiveInt(rawInput.maxPerCompany ?? 10, 10), 1, 10_000);

    // The run's overall cap is the sum of the enabled modes' budgets —
    // the user controls volume entirely from the source sections.
    let maxItems = 0;
    if (enableRecentlyFunded || enableStartupNews) maxItems += maxRecentlyFunded;
    if (enableSearch) maxItems += keywords.length * maxPerKeyword;
    if (enableBackedBy) maxItems += investors.length * maxPerInvestor;
    if (enableCompanyResearch) maxItems += companies.length * maxPerCompany;
    maxItems = clamp(maxItems, 1, 10_000);

    return {
        enableRecentlyFunded,
        enableStartupNews,
        enableSearch,
        enableBackedBy,
        enableCompanyResearch,
        keywords,
        investors,
        companies,
        enableLeadDetails: rawInput.enableLeadDetails !== false,
        maxArticles: clamp(positiveInt(rawInput.maxArticles ?? 100, 100), 1, 500),
        maxAgeDays: rawInput.maxAgeDays ?? 0,
        maxItems,
        maxRecentlyFunded,
        maxPerKeyword,
        maxPerInvestor,
        maxPerCompany,
        region: (rawInput.region ?? 'US').trim() || 'US',
        webhookUrl: (rawInput.webhookUrl ?? '').trim(),
        webhookFormat: rawInput.webhookFormat === 'slack' ? 'slack' : 'json',
    };
}

export function getEnabledModes(input: NormalizedInput): string[] {
    const modes: string[] = [];
    if (input.enableRecentlyFunded) modes.push('recently_funded');
    if (input.enableStartupNews) modes.push('startup_news');
    if (input.enableSearch) modes.push('keyword_search');
    if (input.enableBackedBy) modes.push('backed_by');
    if (input.enableCompanyResearch) modes.push('company_research');
    return modes;
}

export function validateInput(input: NormalizedInput): void {
    const modes = getEnabledModes(input);
    if (!modes.length) {
        throw new Error('No collection modes enabled. Enable at least one mode (recently funded, startup news, keyword search, backed by investor, or company research).');
    }
    if (input.enableSearch && !input.keywords.length) {
        throw new Error('Keyword search is enabled but no keywords are provided.');
    }
    if (input.enableBackedBy && !input.investors.length) {
        throw new Error('Backed by investor is enabled but no investors are provided.');
    }
    if (input.enableCompanyResearch && !input.companies.length) {
        throw new Error('Company research is enabled but no companies are provided.');
    }
}
