import { gotScraping } from 'got-scraping';
import type { LeadRecord, WebhookFormat } from './types.js';

function slackPayload(lead: LeadRecord): Record<string, unknown> {
    const headline = lead.title || lead.matchedSnippet || lead.body || 'New Reddit lead';
    const scoreLine = `*Relevance:* ${lead.relevanceScore}/100  •  *Intent:* ${lead.matchedIntentCategory ?? 'n/a'}`;
    const topicLine = lead.matchedTopicKeywords.length ? `*Topics:* ${lead.matchedTopicKeywords.join(', ')}` : '';
    const authorLine = `*Author:* u/${lead.author ?? 'unknown'}  •  *r/*${lead.subreddit ?? '?'}`;
    const link = lead.postUrl ?? lead.permalink ?? '';

    const lines = [
        `:mag: *New Reddit lead* — <${link}|open thread>`,
        `> ${String(headline).slice(0, 280)}`,
        scoreLine,
        authorLine,
        topicLine,
        lead.matchedSnippet ? `_${lead.matchedSnippet.slice(0, 280)}_` : '',
    ].filter(Boolean);

    return { text: lines.join('\n') };
}

/**
 * Best-effort push of a single lead to a webhook (CRM / Slack / Sheets / Zapier).
 * Failures are swallowed so the run keeps streaming leads to the dataset.
 */
export async function sendWebhook(
    lead: LeadRecord,
    url: string,
    format: WebhookFormat,
    log?: (message: string) => void,
): Promise<void> {
    if (!url) return;
    try {
        const json = format === 'slack' ? slackPayload(lead) : lead;
        await gotScraping({
            url,
            method: 'POST',
            json,
            responseType: 'text',
            timeout: { request: 15_000 },
            retry: { limit: 1 },
            throwHttpErrors: false,
        });
    } catch (error) {
        log?.('Webhook delivery failed');
    }
}
