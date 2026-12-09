/**
 * Intent detection engine. Ported from the Reddit Lead & Intent Finder — identical semantics.
 */

import type { MatchMode } from '../types.js';
import { INTENT_PRESETS, presetsByKeys, type IntentPreset } from './presets.js';

export interface IntentDetection {
    matched: boolean;
    /** Distinct matched categories, ordered by category weight (desc). */
    categories: string[];
    /** Highest-weight matched category. */
    primaryCategory: string | null;
    /** Distinct matched intent phrases. */
    phrases: string[];
    /** Earliest character index of any match in the text (-1 when none). */
    firstIndex: number;
    /** Sum of weights of distinct matched categories — feeds relevance scoring. */
    totalWeight: number;
    /** Total number of distinct phrase matches. */
    phraseCount: number;
}

interface CompiledPattern {
    category: string;
    weight: number;
    phrase: string;
    regex: RegExp | null;
    literal: string | null;
}

const CUSTOM_CATEGORY = 'custom';
const CUSTOM_WEIGHT = 4;
const WORD_BOUNDARY = '[^\\p{L}\\p{N}]';

function escapeRegExp(value: string): string {
    return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export interface IntentEngineOptions {
    presetKeys: string[];
    customPhrases: string[];
    matchMode: MatchMode;
    caseSensitive: boolean;
    onInvalidPattern?: (phrase: string, error: string) => void;
}

export const EMPTY_DETECTION: IntentDetection = {
    matched: false,
    categories: [],
    primaryCategory: null,
    phrases: [],
    firstIndex: -1,
    totalWeight: 0,
    phraseCount: 0,
};

export class IntentEngine {
    private readonly patterns: CompiledPattern[] = [];
    private readonly weightByCategory = new Map<string, number>();
    private readonly caseSensitive: boolean;

    constructor(options: IntentEngineOptions) {
        this.caseSensitive = options.caseSensitive;

        const presets: IntentPreset[] = options.presetKeys.length
            ? presetsByKeys(options.presetKeys)
            : [...INTENT_PRESETS];

        for (const preset of presets) {
            this.weightByCategory.set(preset.category, preset.weight);
            for (const phrase of preset.phrases) {
                this.compile(preset.category, preset.weight, phrase, options);
            }
        }

        if (options.customPhrases.length) {
            this.weightByCategory.set(CUSTOM_CATEGORY, CUSTOM_WEIGHT);
            for (const phrase of options.customPhrases) {
                this.compile(CUSTOM_CATEGORY, CUSTOM_WEIGHT, phrase, options);
            }
        }
    }

    get patternCount(): number {
        return this.patterns.length;
    }

    weightOf(category: string): number {
        return this.weightByCategory.get(category) ?? 0;
    }

    private compile(category: string, weight: number, rawPhrase: string, options: IntentEngineOptions): void {
        const phrase = rawPhrase.trim();
        if (!phrase) return;
        const flags = `${this.caseSensitive ? '' : 'i'}u`;

        if (options.matchMode === 'regex') {
            try {
                this.patterns.push({ category, weight, phrase, regex: new RegExp(phrase, flags), literal: null });
            } catch (error) {
                options.onInvalidPattern?.(phrase, String(error));
            }
            return;
        }

        if (options.matchMode === 'word') {
            const core = escapeRegExp(phrase);
            const source = `(?:^|${WORD_BOUNDARY})(${core})(?:${WORD_BOUNDARY}|$)`;
            try {
                this.patterns.push({ category, weight, phrase, regex: new RegExp(source, flags), literal: null });
            } catch (error) {
                options.onInvalidPattern?.(phrase, String(error));
            }
            return;
        }

        this.patterns.push({
            category,
            weight,
            phrase,
            regex: null,
            literal: this.caseSensitive ? phrase : phrase.toLowerCase(),
        });
    }

    detect(text: string | null | undefined): IntentDetection {
        if (!text) return EMPTY_DETECTION;

        const haystackForLiteral = this.caseSensitive ? text : text.toLowerCase();
        const matchedPhrases = new Set<string>();
        const matchedCategories = new Set<string>();
        let firstIndex = -1;

        for (const pattern of this.patterns) {
            let index = -1;
            if (pattern.regex) {
                const found = pattern.regex.exec(text);
                if (found) {
                    index = typeof found.index === 'number' ? found.index : -1;
                }
            } else if (pattern.literal !== null) {
                index = haystackForLiteral.indexOf(pattern.literal);
            }

            if (index < 0) continue;
            matchedPhrases.add(pattern.phrase);
            matchedCategories.add(pattern.category);
            if (firstIndex < 0 || index < firstIndex) firstIndex = index;
        }

        if (!matchedPhrases.size) return EMPTY_DETECTION;

        const categories = [...matchedCategories].sort(
            (a, b) => (this.weightByCategory.get(b) ?? 0) - (this.weightByCategory.get(a) ?? 0),
        );
        const totalWeight = categories.reduce((sum, category) => sum + (this.weightByCategory.get(category) ?? 0), 0);

        return {
            matched: true,
            categories,
            primaryCategory: categories[0] ?? null,
            phrases: [...matchedPhrases],
            firstIndex,
            totalWeight,
            phraseCount: matchedPhrases.size,
        };
    }
}
