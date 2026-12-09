/**
 * Real-time app alerts: every saved record can also be POSTed to a
 * user-supplied webhook (Slack, Discord, Zapier, Make, n8n, or a custom
 * monitoring bot). Best-effort — failures never stop the run or dataset writes.
 */

import type { DatasetRecord, WebhookFormat } from '../types.js';
import { LogMessages } from './actorLog.js';

function slackPayload(record: DatasetRecord): Record<string, unknown> {
    const anyRec = record as unknown as Record<string, unknown>;
    const title = (anyRec.title as string) || (anyRec.appName as string) || (anyRec.author as string) || 'Google Play find';
    const rating = anyRec.rating != null ? `★ ${anyRec.rating}` : 'unrated';
    const installs = (anyRec.installs as string) || (anyRec.installsRange as string) || null;
    const developer = (anyRec.developer as string) || (anyRec.developerName as string) || 'n/a';
    const price = (anyRec.priceText as string) || (anyRec.price != null ? `${anyRec.price}` : 'Free');
    const url = (anyRec.appUrl as string) || (anyRec.url as string) || '';

    const facts = [
        `*Type:* ${record.featureType}`,
        `*Rating:* ${rating}`,
        installs ? `*Installs:* ${installs}` : '',
        `*Price:* ${price}`,
        `*Developer:* ${developer}`,
    ].filter(Boolean);

    const lines = [
        `:mobile_phone: *${title}*`,
        facts.join('  •  '),
        url ? `<${url}|Open on Google Play>` : '',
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
