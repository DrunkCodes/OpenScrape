import type { ActorInput, NormalizedInput, Section } from './types.js';

const MAX_COMPANIES_CAP = 1_000_000;
/** Stories to read per section — derived from the section's company cap. */
const STORIES_PER_COMPANY = 2;
const MIN_STORIES = 3;
const MAX_STORIES_CAP = 2_000;

function clampInt(value: number | undefined, fallback: number, min: number, max: number): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
    return Math.min(Math.max(Math.floor(value), min), max);
}

function arr(value: string[] | undefined): string[] {
    return Array.isArray(value)
        ? value.filter((item) => item !== null && item !== undefined && String(item).trim() !== '').map((item) => String(item).trim())
        : [];
}

function section(
    enabled: boolean,
    raw: { keywords?: string[]; max?: number; defaultMax?: number },
): Section {
    return {
        enabled,
        keywords: arr(raw.keywords),
        maxCompanies: clampInt(raw.max, raw.defaultMax ?? 10, 1, MAX_COMPANIES_CAP),
    };
}

/** Stories to read for a section, derived from its company cap. */
export function storiesForSection(section: Section): number {
    return clampInt(section.maxCompanies * STORIES_PER_COMPANY, MIN_STORIES, MIN_STORIES, MAX_STORIES_CAP);
}

export function normalizeInput(rawInput: ActorInput): NormalizedInput {
    return {
        recentlyFunded: section(
            rawInput.enableRecentlyFunded === true,
            { keywords: rawInput.recentlyFundedKeywords, max: rawInput.maxRecentlyFunded, defaultMax: 10 },
        ),
        startupNews: section(
            rawInput.enableStartupNews === true,
            { keywords: rawInput.startupNewsKeywords, max: rawInput.maxStartupNews, defaultMax: 10 },
        ),
        search: section(
            rawInput.enableSearch === true,
            { keywords: rawInput.keywords, max: rawInput.maxSearch, defaultMax: 10 },
        ),
        backedBy: section(
            rawInput.enableBackedBy === true,
            { keywords: rawInput.backedByKeywords, max: rawInput.maxBackedBy, defaultMax: 10 },
        ),
        companyResearch: section(
            rawInput.enableCompanyResearch === true,
            { keywords: rawInput.companyResearchKeywords, max: rawInput.maxCompanyResearch, defaultMax: 10 },
        ),
        investors: arr(rawInput.investors),
        companies: arr(rawInput.companies),
        enableLeadDetails: rawInput.enableLeadDetails !== false,
        maxAgeDays: clampInt(rawInput.maxAgeDays, 0, 0, 3_650),
        region: (rawInput.region ?? 'US').trim().toUpperCase() || 'US',
        webhookUrl: (rawInput.webhookUrl ?? '').trim(),
        webhookFormat: rawInput.webhookFormat === 'slack' ? 'slack' : 'json',
    };
}

/** Total company cap across all enabled sections (used by the free-tier gate). */
export function totalMaxItems(input: NormalizedInput): number {
    const enabled = [
        input.recentlyFunded,
        input.startupNews,
        input.search,
        input.backedBy,
        input.companyResearch,
    ].filter((s) => s.enabled);
    return enabled.reduce((sum, s) => sum + s.maxCompanies, 0);
}
