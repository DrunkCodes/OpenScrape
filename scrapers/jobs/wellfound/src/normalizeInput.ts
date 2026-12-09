import type { ActorInput, NormalizedInput, WebhookFormat } from './types.js';

/** Accept an array, or a comma/newline separated string (API users). */
function asList(value: unknown): string[] {
    if (Array.isArray(value)) {
        return value.map(String).map((s) => s.trim()).filter(Boolean);
    }
    if (typeof value === 'string' && value.trim()) {
        return value
            .split(/[;\n]/)
            .map((s) => s.trim())
            .filter(Boolean);
    }
    return [];
}

function nonNegativeInt(value: unknown, fallback: number, cap: number): number {
    if (value === null || value === undefined || value === '') return fallback;
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0) return fallback;
    return Math.min(Math.floor(n), cap);
}

/** Normalize raw Actor input into the shape the runner expects. */
export function normalizeInput(raw: ActorInput): NormalizedInput {
    return {
        enableCompanies: raw.enableCompanies === true,
        enableJobs: raw.enableJobs === true,
        companyKeywords: asList(raw.companyKeywords),
        jobKeywords: asList(raw.jobKeywords),
        feedRemoteOnly: raw.feedRemoteOnly === true,
        feedMaxJobs: nonNegativeInt(raw.feedMaxJobs, 0, 100_000),
        feedMaxCompanies: nonNegativeInt(raw.feedMaxCompanies, 0, 100_000),

        enablePeopleProfiles: raw.enablePeopleProfiles === true,
        peopleUrls: asList(raw.peopleUrls),

        enableLeadDetails: raw.enableLeadDetails !== false,

        webhookUrl: (raw.webhookUrl ?? '').trim(),
        webhookFormat: raw.webhookFormat === 'slack' ? 'slack' : ('json' as WebhookFormat),
    };
}
