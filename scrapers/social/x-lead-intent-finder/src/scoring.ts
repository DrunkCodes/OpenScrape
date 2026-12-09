/**
 * Transparent 0–100 lead scoring: intent(40) + topic(25) + recency(20) + engagement(15),
 * with an optional author-influence bonus that is kept out of the core 100 unless enabled.
 * Same shape as the Reddit scoreLead, adapted to X engagement + follower influence.
 */

import type { ScoreBreakdown } from './types.js';
import type { IntentDetection } from './intent/engine.js';

export interface ScoreInputs {
    intent: IntentDetection;
    topicHits: number;
    createdAt: string | null;
    /** Combined public engagement: likes + retweets + replies + quotes (+ views when present). */
    engagementTotal: number;
    /** Author follower count, used only when useAuthorInfluence is on. */
    followersCount?: number | null;
    useAuthorInfluence?: boolean;
}

const MAX_INTENT = 40;
const MAX_TOPIC = 25;
const MAX_RECENCY = 20;
const MAX_ENGAGEMENT = 15;
const MAX_INFLUENCE = 10;
const ENGAGEMENT_REFERENCE = 100_000;
const INFLUENCE_REFERENCE = 1_000_000;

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
function recencyComponent(createdAt: string | null): number {
    if (!createdAt) return MAX_RECENCY * 0.3;
    const ts = Date.parse(createdAt);
    if (Number.isNaN(ts)) return MAX_RECENCY * 0.3;
    const ageDays = (Date.now() - ts) / (1000 * 60 * 60 * 24);
    if (ageDays <= 1) return MAX_RECENCY;
    if (ageDays <= 7) return MAX_RECENCY * 0.8;
    if (ageDays <= 30) return MAX_RECENCY * 0.55;
    if (ageDays <= 90) return MAX_RECENCY * 0.3;
    if (ageDays <= 365) return MAX_RECENCY * 0.15;
    return MAX_RECENCY * 0.05;
}

/** Engagement: log-scaled combined interactions so a popular tweet ranks a little higher. */
function engagementComponent(engagementTotal: number): number {
    const total = Math.max(0, engagementTotal);
    if (total <= 0) return 0;
    const scaled = (Math.log10(total + 1) / Math.log10(ENGAGEMENT_REFERENCE + 1)) * MAX_ENGAGEMENT;
    return clamp(scaled, 0, MAX_ENGAGEMENT);
}

/** Optional bonus that nudges high-follower prospects up the ranking. */
function influenceComponent(followersCount: number | null | undefined): number {
    const followers = Math.max(0, followersCount ?? 0);
    if (followers <= 0) return 0;
    const scaled = (Math.log10(followers + 1) / Math.log10(INFLUENCE_REFERENCE + 1)) * MAX_INFLUENCE;
    return clamp(scaled, 0, MAX_INFLUENCE);
}

export function scoreLead(inputs: ScoreInputs): { relevanceScore: number; breakdown: ScoreBreakdown } {
    const breakdown: ScoreBreakdown = {
        intent: Math.round(intentComponent(inputs.intent)),
        topic: Math.round(topicComponent(inputs.topicHits)),
        recency: Math.round(recencyComponent(inputs.createdAt)),
        engagement: Math.round(engagementComponent(inputs.engagementTotal)),
    };

    const core = clamp(
        breakdown.intent + breakdown.topic + breakdown.recency + breakdown.engagement,
        0,
        100,
    );

    if (inputs.useAuthorInfluence) {
        const influence = Math.round(influenceComponent(inputs.followersCount));
        breakdown.authorInfluence = influence;
        return { relevanceScore: clamp(core + influence, 0, 100), breakdown };
    }

    return { relevanceScore: core, breakdown };
}
