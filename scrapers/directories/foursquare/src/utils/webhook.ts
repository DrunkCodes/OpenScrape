/**
 * Real-time place alerts: every saved record can also be POSTed to a
 * user-supplied webhook (Slack, Discord, Zapier, Make, n8n, a CRM, or a Google
 * Sheet). Best-effort — failures never stop the run or dataset writes.
 */

import type { PlaceRecord, WebhookFormat } from '../types.js';
import { LogMessages } from './actorLog.js';

function slackPayload(record: PlaceRecord): Record<string, unknown> {
    const facts = [
        `*Feature:* ${record.featureType}`,
        record.category ? `*Category:* ${record.category}` : '',
        record.address ? `*Address:* ${record.address}` : '',
        record.phone ? `*Phone:* ${record.phone}` : '',
        record.email ? `*Email:* ${record.email}` : '',
        record.rating !== null && record.rating !== undefined
            ? `*Rating:* ${record.rating}${record.reviewCount ? ` (${record.reviewCount} reviews)` : ''}`
            : '',
        record.hours?.length ? `*Hours:* ${record.hours.length} day(s) on file` : '',
    ].filter(Boolean);

    const lines = [
        `:round_pushpin: *${record.name || 'Foursquare place'}*`,
        facts.join('  •  '),
        record.website ? `<${record.website}|Website>` : '',
        record.foursquareUrl ? `<${record.foursquareUrl}|Open on Foursquare>` : '',
    ].filter(Boolean);

    return { text: lines.join('\n') };
}

/** Best-effort webhook push — failures never stop the run or dataset writes. */
export async function sendWebhook(
    record: PlaceRecord,
    url: string,
    format: WebhookFormat,
    log?: (message: string) => void,
): Promise<boolean> {
    if (!url) return false;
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
        if (!response.ok) {
            log?.(LogMessages.webhookFailed);
            return false;
        }
        return true;
    } catch {
        log?.(LogMessages.webhookFailed);
        return false;
    }
}