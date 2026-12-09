import type { LexiconPreset } from '../types.js';

const NEGATORS = new Set(['not', 'no', 'never', 'none', 'nobody', 'nothing', 'neither', 'nowhere', 'hardly', 'barely', "n't", 'without']);
const BOOSTERS: Record<string, number> = {
    very: 1.5,
    extremely: 1.8,
    incredibly: 1.8,
    really: 1.3,
    super: 1.4,
    so: 1.2,
    too: 1.2,
    highly: 1.4,
    absolutely: 1.5,
    totally: 1.3,
};
const DAMPENERS: Record<string, number> = {
    slightly: 0.5,
    somewhat: 0.6,
    barely: 0.4,
    kind: 0.7,
    kinda: 0.7,
    sort: 0.7,
};

const EMOJI_SCORES: Record<string, number> = {
    '🚀': 0.8,
    '🌙': 0.7,
    '📈': 0.6,
    '💎': 0.5,
    '🐂': 0.6,
    '🐻': -0.6,
    '📉': -0.6,
    '💩': -0.7,
    '😍': 0.7,
    '😊': 0.5,
    '😂': 0.3,
    '😭': -0.5,
    '😡': -0.7,
    '👎': -0.6,
    '👍': 0.5,
    '🔥': 0.4,
    '💀': -0.4,
    '🤡': -0.5,
};

const GENERAL_LEXICON: Record<string, number> = {
    good: 0.6,
    great: 0.7,
    excellent: 0.8,
    amazing: 0.8,
    awesome: 0.7,
    love: 0.8,
    best: 0.7,
    happy: 0.6,
    bad: -0.6,
    terrible: -0.8,
    awful: -0.8,
    hate: -0.8,
    worst: -0.8,
    poor: -0.5,
    sad: -0.5,
    angry: -0.6,
    disappointed: -0.6,
    broken: -0.5,
    fail: -0.6,
    failed: -0.6,
    success: 0.6,
    win: 0.5,
    winning: 0.6,
    lose: -0.5,
    losing: -0.5,
    recommend: 0.5,
    avoid: -0.5,
    scam: -0.8,
    fraud: -0.8,
    legit: 0.4,
    quality: 0.4,
    garbage: -0.7,
    trash: -0.6,
};

const FINANCE_LEXICON: Record<string, number> = {
    ...GENERAL_LEXICON,
    moon: 0.7,
    mooning: 0.8,
    bullish: 0.7,
    bearish: -0.7,
    calls: 0.5,
    puts: -0.4,
    yolo: 0.3,
    rug: -0.8,
    rugpull: -0.9,
    dump: -0.7,
    dumping: -0.7,
    pump: 0.5,
    pumping: 0.6,
    squeeze: 0.5,
    short: -0.3,
    bagholder: -0.6,
    diamond: 0.5,
    hands: 0.3,
    paper: -0.3,
    crash: -0.8,
    rally: 0.6,
    breakout: 0.6,
    oversold: 0.4,
    overbought: -0.3,
    undervalued: 0.5,
    overvalued: -0.5,
    bankrupt: -0.9,
    earnings: 0.1,
    beat: 0.5,
    miss: -0.5,
    guidance: 0.0,
    buy: 0.4,
    sell: -0.4,
    hold: 0.1,
    long: 0.3,
    shorting: -0.4,
    green: 0.4,
    red: -0.4,
    tendies: 0.5,
    loss: -0.6,
    gain: 0.6,
    profit: 0.6,
    debt: -0.4,
};

const PRODUCT_LEXICON: Record<string, number> = {
    ...GENERAL_LEXICON,
    buggy: -0.7,
    glitch: -0.5,
    glitchy: -0.6,
    refund: -0.6,
    'worth it': 0.6,
    overpriced: -0.6,
    underrated: 0.5,
    overrated: -0.4,
    sleek: 0.5,
    intuitive: 0.5,
    confusing: -0.5,
    unreliable: -0.7,
    durable: 0.5,
    fragile: -0.5,
    upgrade: 0.4,
    downgraded: -0.4,
    subscription: -0.2,
    cancel: -0.4,
    support: 0.2,
    warranty: 0.2,
    defective: -0.8,
    'love it': 0.8,
    'hate it': -0.8,
    'works great': 0.7,
    'does not work': -0.7,
    'stopped working': -0.7,
    recommend: 0.6,
    'do not buy': -0.7,
    'must have': 0.7,
    disappointing: -0.6,
    satisfied: 0.6,
    unsatisfied: -0.6,
};

export function getPresetLexicon(preset: LexiconPreset): Record<string, number> {
    switch (preset) {
        case 'finance':
            return { ...FINANCE_LEXICON };
        case 'product':
            return { ...PRODUCT_LEXICON };
        default:
            return { ...GENERAL_LEXICON };
    }
}

export function buildLexicon(preset: LexiconPreset, custom: Record<string, number>): Record<string, number> {
    return { ...getPresetLexicon(preset), ...custom };
}

function tokenize(text: string): string[] {
    return text
        .toLowerCase()
        .replace(/[^\p{L}\p{N}\s$]/gu, ' ')
        .split(/\s+/)
        .filter(Boolean);
}

function clampScore(score: number): number {
    return Math.max(-1, Math.min(1, score));
}

export interface LexiconScoreResult {
    score: number;
    terms: string[];
}

export function scoreWithLexicon(text: string, lexicon: Record<string, number>): LexiconScoreResult {
    if (!text.trim()) {
        return { score: 0, terms: [] };
    }

    let total = 0;
    let count = 0;
    const matchedTerms: string[] = [];
    const lower = text.toLowerCase();

    for (const [phrase, value] of Object.entries(lexicon)) {
        if (phrase.includes(' ')) {
            if (lower.includes(phrase)) {
                total += value;
                count += 1;
                matchedTerms.push(phrase);
            }
            continue;
        }
    }

    const tokens = tokenize(text);
    let negated = false;
    let booster = 1;

    for (let i = 0; i < tokens.length; i += 1) {
        const token = tokens[i]!;
        if (NEGATORS.has(token)) {
            negated = true;
            continue;
        }
        if (BOOSTERS[token]) {
            booster = BOOSTERS[token]!;
            continue;
        }
        if (DAMPENERS[token]) {
            booster = DAMPENERS[token]!;
            continue;
        }

        const wordScore = lexicon[token];
        if (wordScore !== undefined) {
            let adjusted = wordScore * booster;
            if (negated) adjusted *= -0.75;
            total += adjusted;
            count += 1;
            matchedTerms.push(token);
        }

        negated = false;
        booster = 1;
    }

    for (const [emoji, value] of Object.entries(EMOJI_SCORES)) {
        if (text.includes(emoji)) {
            total += value;
            count += 1;
            matchedTerms.push(emoji);
        }
    }

    if (count === 0) {
        return { score: 0, terms: [] };
    }

    return {
        score: clampScore(total / Math.sqrt(count)),
        terms: [...new Set(matchedTerms)],
    };
}

export function labelFromScore(score: number): 'positive' | 'neutral' | 'negative' {
    if (score >= 0.15) return 'positive';
    if (score <= -0.15) return 'negative';
    return 'neutral';
}
