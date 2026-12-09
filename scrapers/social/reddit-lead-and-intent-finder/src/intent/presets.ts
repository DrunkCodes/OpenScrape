export interface IntentPreset {
    /** Category key, also used in input as a toggle value. */
    category: string;
    /** Human-readable label. */
    label: string;
    /** Relative strength of this intent category (used in scoring). */
    weight: number;
    /** Built-in phrases that signal this intent. */
    phrases: string[];
}

/**
 * Built-in intent categories. Phrases are matched case-insensitively by default.
 * Order matters only for tie-breaking the "primary" category (higher weight wins).
 */
export const INTENT_PRESETS: readonly IntentPreset[] = [
    {
        category: 'buying_intent',
        label: 'Buying intent',
        weight: 5,
        phrases: [
            'ready to buy',
            'looking to buy',
            'want to buy',
            'budget for',
            'our budget',
            'pricing',
            'how much does it cost',
            'worth it',
            'worth paying',
            'willing to pay',
            'pay for',
            'purchase',
            'free trial',
            'demo',
            'sign up for',
        ],
    },
    {
        category: 'alternative_seeking',
        label: 'Alternative seeking',
        weight: 4,
        phrases: [
            'alternative to',
            'alternatives to',
            'switching from',
            'switch from',
            'moving away from',
            'instead of',
            'replacement for',
            'migrate from',
            ' vs ',
            'compared to',
            'better than',
        ],
    },
    {
        category: 'seeking_recommendation',
        label: 'Seeking recommendation',
        weight: 3,
        phrases: [
            'recommend',
            'recommendation',
            'recommendations',
            'any suggestions',
            'suggestions for',
            'what should i use',
            'what do you use',
            'looking for a',
            'looking for an',
            'looking for something',
            'best tool for',
            'best app for',
            'best software for',
            'best way to',
            'which tool',
            'any good',
        ],
    },
    {
        category: 'problem_help',
        label: 'Problem / help',
        weight: 2,
        phrases: [
            'how do i',
            'how can i',
            'how to',
            'anyone know',
            'anyone else',
            'need help',
            'help with',
            'struggling with',
            "can't figure out",
            "can't get",
            "doesn't work",
            'not working',
            'is there a way to',
        ],
    },
    {
        category: 'pain_point',
        label: 'Pain point',
        weight: 3,
        phrases: [
            'frustrated with',
            'frustrating',
            'hate that',
            'i hate',
            'too expensive',
            'so expensive',
            'wish there was',
            'wish it',
            'fed up with',
            'sick of',
            'tired of',
            'annoyed with',
            'nightmare',
            'pain to use',
        ],
    },
];

export const INTENT_PRESET_KEYS: readonly string[] = INTENT_PRESETS.map((preset) => preset.category);

export function presetsByKeys(keys: string[]): IntentPreset[] {
    const wanted = new Set(keys);
    return INTENT_PRESETS.filter((preset) => wanted.has(preset.category));
}
