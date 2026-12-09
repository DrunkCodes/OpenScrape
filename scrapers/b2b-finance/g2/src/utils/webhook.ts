/**
 * Real-time SaaS intel: every saved record can also be POSTed to a
 * user-supplied webhook (Slack, Discord, Zapier, Make, n8n, or a custom
 * competitor-watching workflow). Best-effort — failures never stop the run
 * or dataset writes.
 */

import type { DatasetRecord, WebhookFormat } from '../types.js';
import { LogMessages } from './actorLog.js';

function firstText(record: DatasetRecord, keys: string[]): string | null {
    const bag = record as unknown as Record<string, unknown>;
    for (const key of keys) {
        const value = bag[key];
        if (typeof value === 'string' && value.trim()) return value.trim();
    }
    return null;
}

function slackPayload(record: DatasetRecord): Record<string, unknown> {
    const bag = record as unknown as Record<string, unknown>;
    const name = firstText(record, ['product_name', 'name', 'title']) ?? 'G2 listing';
    const category = firstText(record, ['category', 'primary_category']);
    const website = firstText(record, ['website', 'vendor_url']);
    const rating = bag.rating ?? bag.stars;
    const reviews = bag.review_count;
    const url = firstText(record, ['product_url', 'url']) ?? '';

    const facts = [
        `*Type:* ${record.featureType}`,
        category ? `*Category:* ${category}` : '',
        rating != null ? `*Rating:* ${rating}/5` : '',
        reviews != null ? `*Reviews:* ${reviews}` : '',
        website ? `*Website:* ${website}` : '',
    ].filter(Boolean);

    const lines = [
        `:star: *${name}*`,
        facts.join('  •  '),
        url ? `<${url}|Open on G2>` : '',
    ].filter(Boolean);

    return { text: lines.join('\n') };
}

/** Best-effort webhook push — failures never stop the run or dataset writes. */
export async function sendWebhook(
    record: DatasetRecord,
    url: string,
    format: WebhookFormat,
    log?: (message: string) => void,
): Promise<void> {
    if (!url) return;
    try {
        const payload = format === 'slack' ? slackPayload(record) : record;
        const response = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(15_000),
        });
        // Drain the body so the connection can be reused
        await response.arrayBuffer().catch(() => undefined);
    } catch {
        log?.(LogMessages.webhookFailed);
    }
}
