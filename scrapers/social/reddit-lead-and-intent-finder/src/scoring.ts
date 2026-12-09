import type { ScoreBreakdown } from './types.js';
import type { IntentDetection } from './intent/engine.js';

export interface ScoreInputs {
    intent: IntentDetection;
    topicHits: number;
    createdUtc: number | null;
    postScore: number | null;
}

const MAX_INTENT = 40;
const MAX_TOPIC = 25;
const MAX_RECENCY = 20;
const MAX_ENGAGEMENT = 15;

function clamp(value: number, min: number, max: number): number {
    return Math.min(Math.max(value, min), max);
}

/** Intent strength: a base for any match, plus bonuses for category weight and extra phrases. */
function intentComponent(intent: IntentDetection): number {
    if (!intent.matched) return 0;
    const base = 18;
    const weightBonus = clamp(intent.totalWeight * 2.5, 0, 14);
    const phraseBonus = clamp((intent.phraseCount - 1) * 4, 0, 8);
    return clamp(base + weightBonus + phraseBonus, 0, MAX_INTENT);
}

/** Topic relevance: first keyword is worth the most, extras add smaller increments. */
function topicComponent(topicHits: number): number {
    if (topicHits <= 0) return 0;
    return clamp(15 + (topicHits - 1) * 5, 0, MAX_TOPIC);
}

/** Recency: fresher intent is warmer. */
function recencyComponent(createdUtc: number | null): number {
    if (!createdUtc) return MAX_RECENCY * 0.3;
    const ageDays = (Date.now() - createdUtc * 1000) / (1000 * 60 * 60 * 24);
    if (ageDays <= 1) return MAX_RECENCY;
    if (ageDays <= 7) return MAX_RECENCY * 0.8;
    if (ageDays <= 30) return MAX_RECENCY * 0.55;
    if (ageDays <= 90) return MAX_RECENCY * 0.3;
    if (ageDays <= 365) return MAX_RECENCY * 0.15;
    return MAX_RECENCY * 0.05;
}

/** Engagement: log-scaled upvotes, so a popular thread ranks a little higher. */
function engagementComponent(postScore: number | null): number {
    const score = Math.max(0, postScore ?? 0);
    if (score <= 0) return 0;
    const scaled = (Math.log10(score + 1) / Math.log10(1001)) * MAX_ENGAGEMENT;
    return clamp(scaled, 0, MAX_ENGAGEMENT);
}

export function scoreLead(inputs: ScoreInputs): { relevanceScore: number; breakdown: ScoreBreakdown } {
    const breakdown: ScoreBreakdown = {
        intent: Math.round(intentComponent(inputs.intent)),
        topic: Math.round(topicComponent(inputs.topicHits)),
        recency: Math.round(recencyComponent(inputs.createdUtc)),
        engagement: Math.round(engagementComponent(inputs.postScore)),
    };
    const relevanceScore = clamp(
        breakdown.intent + breakdown.topic + breakdown.recency + breakdown.engagement,
        0,
        100,
    );
    return { relevanceScore, breakdown };
}
