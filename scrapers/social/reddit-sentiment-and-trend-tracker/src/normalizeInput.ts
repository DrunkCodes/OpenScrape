import type { ActorInput, NormalizedInput, NormalizedTerm } from './types.js';

function clamp(value: number, min: number, max: number): number {
    return Math.min(Math.max(value, min), max);
}

function normalizeTermsFromObjects(raw: ActorInput['terms']): NormalizedTerm[] {
    if (!raw?.length) return [];

    return raw
        .map((entry) => {
            if (typeof entry === 'string') {
                const label = entry.trim();
                return { label, aliases: [label] };
            }
            const label = entry.label.trim();
            const aliases = (entry.aliases ?? []).map((a) => a.trim()).filter(Boolean);
            const unique = [...new Set([label, ...aliases].filter(Boolean))];
            return { label: label || unique[0] || 'term', aliases: unique.length ? unique : [label] };
        })
        .filter((t) => t.label);
}

function parseTermGroupEntry(entry: string): NormalizedTerm | null {
    const trimmed = entry.trim();
    if (!trimmed) return null;

    const colonIndex = trimmed.indexOf(':');
    if (colonIndex === -1) {
        return { label: trimmed, aliases: [trimmed] };
    }

    const label = trimmed.slice(0, colonIndex).trim();
    const aliasPart = trimmed.slice(colonIndex + 1).trim();
    const aliases = aliasPart
        ? aliasPart
              .split(',')
              .map((a) => a.trim())
              .filter(Boolean)
        : [];

    const unique = [...new Set([label, ...aliases].filter(Boolean))];
    if (!unique.length) return null;

    return {
        label: label || unique[0]!,
        aliases: unique,
    };
}

function normalizeTermGroups(raw: string[] | undefined): NormalizedTerm[] {
    if (!raw?.length) return [];

    return raw.map(parseTermGroupEntry).filter((term): term is NormalizedTerm => term !== null);
}

function parseLexiconEntry(entry: string): [string, number] | null {
    const trimmed = entry.trim();
    if (!trimmed) return null;

    const colonIndex = trimmed.lastIndexOf(':');
    if (colonIndex <= 0) return null;

    const word = trimmed.slice(0, colonIndex).trim().toLowerCase();
    const score = Number.parseFloat(trimmed.slice(colonIndex + 1).trim());
    if (!word || Number.isNaN(score)) return null;

    return [word, clamp(score, -1, 1)];
}

function normalizeCustomLexicon(
    entries: string[] | undefined,
    objectLexicon: Record<string, number> | undefined,
): Record<string, number> {
    const lexicon: Record<string, number> = { ...(objectLexicon ?? {}) };

    for (const entry of entries ?? []) {
        const parsed = parseLexiconEntry(entry);
        if (parsed) {
            const [word, score] = parsed;
            lexicon[word] = score;
        }
    }

    return lexicon;
}

export function normalizeInput(raw: ActorInput): NormalizedInput {
    const termsFromGroups = normalizeTermGroups(raw.termGroups);
    const termsFromObjects = normalizeTermsFromObjects(raw.terms);
    const terms = termsFromGroups.length ? termsFromGroups : termsFromObjects;

    const subreddits = (raw.subreddits ?? ['stocks', 'wallstreetbets']).map((s) => s.trim()).filter(Boolean);

    return {
        terms,
        mode: raw.mode ?? 'both',
        subreddits: subreddits.length ? subreddits : ['all'],
        searchQueries: (raw.searchQueries ?? []).map((q) => q.trim()).filter(Boolean),
        stream: raw.stream ?? 'both',
        interval: raw.interval ?? 'day',
        lexiconPreset: raw.lexiconPreset ?? 'finance',
        customLexicon: normalizeCustomLexicon(raw.customLexiconEntries, raw.customLexicon),
        useLlmSentiment: raw.useLlmSentiment === true,
        openaiApiKey: raw.openaiApiKey?.trim() ?? '',
        searchSort: raw.searchSort ?? 'relevance',
        searchTime: raw.searchTime ?? 'week',
        resultsPerTerm: clamp(raw.resultsPerTerm ?? 100, 1, 1000),
        lookback: clamp(raw.lookback ?? 500, 1, 1000),
        minScore: raw.minScore ?? 0,
        includeNsfw: raw.includeNsfw === true,
        ignoreKeywords: (raw.ignoreKeywords ?? []).map((k) => k.trim()).filter(Boolean),
        subredditAllowlist: (raw.subredditAllowlist ?? []).map((s) => s.trim().replace(/^r\//i, '')).filter(Boolean),
        subredditDenylist: (raw.subredditDenylist ?? []).map((s) => s.trim().replace(/^r\//i, '')).filter(Boolean),
        topN: clamp(raw.topN ?? 10, 1, 50),
        emitMentions: raw.emitMentions !== false,
        emitAggregates: raw.emitAggregates !== false,
        spikeThreshold: raw.spikeThreshold ?? 0,
        webhookUrl: raw.webhookUrl?.trim() ?? '',
        webhookFormat: raw.webhookFormat ?? 'json',
        sinceId: raw.sinceId?.trim() ?? '',
        maxItems: raw.maxItems ?? 0,
        includeRaw: raw.includeRaw === true,
        redditClientId: raw.redditClientId,
        redditClientSecret: raw.redditClientSecret,
    };
}

export function validateInput(input: NormalizedInput): void {
    if (!input.terms.length) {
        throw new Error(
            'At least one keyword is required. Add entries under Keywords to track (e.g. Nvidia: NVDA, $NVDA).',
        );
    }
    if (input.useLlmSentiment && !input.openaiApiKey) {
        throw new Error('LLM sentiment is enabled but no API key was provided.');
    }
}
