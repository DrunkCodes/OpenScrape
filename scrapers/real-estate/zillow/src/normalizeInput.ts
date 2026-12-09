import type { ActorInput, NormalizedInput, PropertyStatus, WebhookFormat } from './types.js';

const MAX_ITEMS_CAP = 50_000;
const MAX_PER_LOCATION_CAP = 500;

const PROPERTY_STATUSES: PropertyStatus[] = ['for_sale', 'for_rent', 'sold', 'pending', 'all'];

/** Accept an array, or a comma/newline separated string (API users). */
function asList(value: unknown): string[] {
    if (Array.isArray(value)) {
        return value.map(String).map((s) => s.trim()).filter(Boolean);
    }
    if (typeof value === 'string' && value.trim()) {
        return value
            .split(/[,;\n]/)
            .map((s) => s.trim())
            .filter(Boolean);
    }
    return [];
}

function asNum(value: unknown): number | undefined {
    if (value === null || value === undefined || value === '') return undefined;
    const n = Number(value);
    return Number.isFinite(n) ? n : undefined;
}

function asNullableNum(value: unknown): number | null {
    const n = asNum(value);
    return n === undefined ? null : n;
}

function positiveInt(value: number | undefined, fallback: number, cap: number): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
    return Math.min(Math.max(Math.floor(value), 1), cap);
}

/** Normalize raw Actor input into the shape the runner expects. */
export function normalizeInput(raw: ActorInput): NormalizedInput {
    const rawStatus = String(raw.searchStatus ?? 'for_sale')
        .replace(/-/g, '_')
        .toLowerCase();
    const searchStatus: PropertyStatus = (PROPERTY_STATUSES as string[]).includes(rawStatus)
        ? (rawStatus as PropertyStatus)
        : 'for_sale';

    return {
        enableSearch: raw.enableSearch !== false,
        searchLocations: asList(raw.searchLocations),
        searchStatus,
        searchMaxResults: positiveInt(raw.searchMaxResults, 20, MAX_PER_LOCATION_CAP),
        searchMinPrice: asNullableNum(raw.searchMinPrice),
        searchMaxPrice: asNullableNum(raw.searchMaxPrice),
        searchMinBeds: asNullableNum(raw.searchMinBeds),
        searchMaxBeds: asNullableNum(raw.searchMaxBeds),
        searchMinBaths: asNullableNum(raw.searchMinBaths),

        enablePropertyDetails: raw.enablePropertyDetails !== false,
        propertyUrls: asList(raw.propertyUrls),
        propertyIds: asList(raw.propertyIds),

        enableAgentDetails: raw.enableAgentDetails === true,
        agentUrls: asList(raw.agentUrls),
        agentIds: asList(raw.agentIds),

        enableLeadDetails: raw.enableLeadDetails !== false,

        maxItems: positiveInt(raw.maxItems, 10_000, MAX_ITEMS_CAP),
        webhookUrl: (raw.webhookUrl ?? '').trim(),
        webhookFormat: raw.webhookFormat === 'slack' ? 'slack' : ('json' as WebhookFormat),
    };
}
