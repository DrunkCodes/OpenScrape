import type { ActorInput, NormalizedInput, WebhookFormat } from './types.js';

function asList(v: unknown): string[] {
    if (Array.isArray(v)) return v.map(String).map((s) => s.trim()).filter(Boolean);
    if (typeof v === 'string' && v.trim()) {
        return v
            .split(/[\n]/)
            .map((s) => s.trim())
            .filter(Boolean);
    }
    return [];
}

export function normalizeInput(raw: ActorInput): NormalizedInput {
    const searchTasks = (raw.searchTasks ?? [])
        .map((t) => ({
            practiceArea: String(t?.practiceArea ?? '').trim(),
            location: String(t?.location ?? '').trim(),
            lawyersPerTask: Number(t?.lawyersPerTask) > 0 ? Number(t?.lawyersPerTask) : undefined,
        }))
        .filter((t) => t.practiceArea.length > 0 && t.location.length > 0);

    const webhookFormat: WebhookFormat = raw.webhookFormat === 'slack' ? 'slack' : 'json';

    return {
        enableSearch: raw.enableSearch !== false,
        searchTasks,
        lawyersPerTask: Number(raw.lawyersPerTask) > 0 ? Number(raw.lawyersPerTask) : 10,
        maxDepthPerTask: Math.min(Math.max(Number(raw.maxDepthPerTask) > 0 ? Number(raw.maxDepthPerTask) : 20, 1), 100),
        minRating:
            raw.minRating != null && Number.isFinite(Number(raw.minRating))
                ? Math.min(Math.max(Number(raw.minRating), 0), 5)
                : null,

        enableLeadDetails: raw.enableLeadDetails !== false,
        crawlFirmSites: raw.crawlFirmSites !== false,

        enableProfileUrls: raw.enableProfileUrls === true,
        profileUrls: asList(raw.profileUrls),

        maxItems: Number(raw.maxItems) > 0 ? Number(raw.maxItems) : 10_000,
        webhookUrl: typeof raw.webhookUrl === 'string' ? raw.webhookUrl.trim() : '',
        webhookFormat,
    };
}
