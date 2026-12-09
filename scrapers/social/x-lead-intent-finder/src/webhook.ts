/**
 * Best-effort push of a single lead to a webhook (CRM / Slack / Sheets / Zapier).
 * Failures are swallowed so the run keeps streaming leads to the dataset.
 */

import axios from 'axios';
import type { LeadRecord, WebhookFormat } from './types.js';

function slackPayload(lead: LeadRecord): Record<string, unknown> {
    const headline = lead.matchedSnippet || lead.text || 'New X lead';
    const scoreLine = `*Relevance:* ${lead.relevanceScore}/100  •  *Intent:* ${lead.matchedIntentCategory ?? 'n/a'}`;
    const authorLine = `*Author:* @${lead.authorUsername ?? 'unknown'}${
        lead.authorName ? ` (${lead.authorName})` : ''
    }`;
    const topicLine = lead.matchedTopicKeywords.length ? `*Topics:* ${lead.matchedTopicKeywords.join(', ')}` : '';
    const link = lead.tweetUrl ?? '';

    const lines = [
        `:mag: *New X lead* — <${link}|open tweet>`,
        `> ${String(headline).slice(0, 280)}`,
        scoreLine,
        authorLine,
        topicLine,
    ].filter(Boolean);

    return { text: lines.join('\n') };
}

export async function sendWebhook(
    lead: LeadRecord,
    url: string,
    format: WebhookFormat,
    log?: (message: string) => void,
): Promise<void> {
    if (!url) return;
    try {
        const body = format === 'slack' ? slackPayload(lead) : lead;
        await axios.post(url, body, {
            timeout: 15_000,
            headers: { 'Content-Type': 'application/json' },
            validateStatus: () => true,
        });
    } catch (error) {
        log?.(`Webhook delivery failed: ${String(error)}`);
    }
}
