/**
 * Real-time lead alerts: every saved record can also be POSTed to a
 * user-supplied webhook (Slack, Discord, Zapier, Make, n8n, or a custom
 * outreach bot). Best-effort — failures never stop the run or dataset writes.
 */

import type { DatasetRecord, WebhookFormat } from '../types.js';
import { LogMessages } from './actorLog.js';

function slackPayload(record: DatasetRecord): Record<string, unknown> {
    const anyRec = record as unknown as Record<string, unknown>;
    const title = (anyRec.business_name as string) || (anyRec.reviewer_name as string) || 'MerchantCircle find';
    const phone = (anyRec.phone as string) || 'n/a';
    const city = (anyRec.city as string) || '';
    const region = (anyRec.region as string) || '';
    const place = [city, region].filter(Boolean).join(', ') || 'n/a';
    const rating = anyRec.rating != null ? `★ ${anyRec.rating}` : anyRec.review_rating != null ? `★ ${anyRec.review_rating}` : null;
    const url = (anyRec.business_url as string) || (anyRec.url as string) || '';

    const facts = [
        `*Type:* ${record.featureType}`,
        `*Phone:* ${phone}`,
        `*Location:* ${place}`,
        rating,
    ].filter(Boolean);

    const lines = [
        `:office: *${title}*`,
        facts.join('  •  '),
        url ? `<${url}|Open on MerchantCircle>` : '',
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
