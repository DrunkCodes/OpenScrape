import type { ActorInput, FilterPreset } from '../types.js';

export type FilterPresetValues = Partial<ActorInput>;

export const FILTER_PRESETS: Record<Exclude<FilterPreset, 'none' | 'custom'>, FilterPresetValues> = {
    lead_gen: {
        filterRequirePhone: true,
        filterMinRating: 3,
        includeEmailFromWebsite: true,
        searchEnrichContacts: true,
    },
    seo_audit: {
        filterMinReviewCount: 5,
        includeHours: true,
        filterExcludeClosed: true,
    },
    high_rating: {
        filterMinRating: 4,
        filterMinReviewCount: 10,
    },
};

/**
 * Merge a named filter preset into input.
 * Explicit user-provided fields override preset values.
 */
export function mergeFilterPreset(input: ActorInput): ActorInput {
    const preset = input.filterPreset;
    if (!preset || preset === 'none' || preset === 'custom') {
        return input;
    }

    const presetValues = FILTER_PRESETS[preset];
    if (!presetValues) {
        return input;
    }

    const merged: ActorInput = { ...presetValues };
    for (const [key, value] of Object.entries(input)) {
        if (value !== undefined) {
            (merged as Record<string, unknown>)[key] = value;
        }
    }
    return merged;
}

export function listFilterPresets(): FilterPreset[] {
    return ['none', 'lead_gen', 'seo_audit', 'high_rating', 'custom'];
}
