import type { LexiconPreset, SentimentLabel, SentimentResult } from '../types.js';
import { buildLexicon, labelFromScore, scoreWithLexicon } from './lexicon.js';

export interface SentimentEngineOptions {
    preset: LexiconPreset;
    customLexicon: Record<string, number>;
    useLlm?: boolean;
    openaiApiKey?: string;
    log?: (message: string) => void;
}

export class SentimentEngine {
    private readonly lexicon: Record<string, number>;
    private readonly useLlm: boolean;
    private readonly openaiApiKey: string;
    private readonly log?: (message: string) => void;
    private llmCache = new Map<string, SentimentResult>();

    constructor(options: SentimentEngineOptions) {
        this.lexicon = buildLexicon(options.preset, options.customLexicon);
        this.useLlm = options.useLlm === true && Boolean(options.openaiApiKey);
        this.openaiApiKey = options.openaiApiKey ?? '';
        this.log = options.log;
    }

    scoreSync(text: string): SentimentResult {
        const { score, terms } = scoreWithLexicon(text, this.lexicon);
        return {
            score,
            label: labelFromScore(score),
            terms,
        };
    }

    async score(text: string): Promise<SentimentResult> {
        if (!this.useLlm) {
            return this.scoreSync(text);
        }

        const cacheKey = text.slice(0, 500);
        const cached = this.llmCache.get(cacheKey);
        if (cached) return cached;

        try {
            const llmResult = await this.scoreWithLlm(text);
            this.llmCache.set(cacheKey, llmResult);
            return llmResult;
        } catch {
            this.log?.('LLM sentiment unavailable — using built-in lexicon');
            return this.scoreSync(text);
        }
    }

    private async scoreWithLlm(text: string): Promise<SentimentResult> {
        const response = await fetch('https://api.openai.com/v1/chat/completions', {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${this.openaiApiKey}`,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                model: 'gpt-4o-mini',
                temperature: 0,
                response_format: { type: 'json_object' },
                messages: [
                    {
                        role: 'system',
                        content:
                            'Score Reddit text sentiment. Return JSON: {"score": number between -1 and 1, "label": "positive"|"neutral"|"negative", "terms": string[]}',
                    },
                    { role: 'user', content: text.slice(0, 2000) },
                ],
            }),
        });

        if (!response.ok) {
            throw new Error('Sentiment service unavailable');
        }

        const payload = (await response.json()) as {
            choices?: Array<{ message?: { content?: string } }>;
        };
        const content = payload.choices?.[0]?.message?.content;
        if (!content) throw new Error('Empty LLM response');

        const parsed = JSON.parse(content) as { score?: number; label?: SentimentLabel; terms?: string[] };
        const score = typeof parsed.score === 'number' ? Math.max(-1, Math.min(1, parsed.score)) : 0;
        const label = parsed.label ?? labelFromScore(score);
        return {
            score,
            label,
            terms: Array.isArray(parsed.terms) ? parsed.terms : [],
        };
    }
}
