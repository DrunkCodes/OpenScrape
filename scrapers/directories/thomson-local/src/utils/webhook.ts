/**
 * Real-time lead alerts: every saved record can also be POSTed to a
 * user-supplied webhook (Slack, Zapier, Make, n8n, or a custom CRM intake).
 * Best-effort — failures never stop the run or dataset writes.
 */

import type { DatasetRecord, WebhookFormat } from '../types.js';
import { LogMessages } from './actorLog.js';

function slackPayload(record: DatasetRecord): Record<string, unknown> {
    const anyRec = record as unknown as Record<string, unknown>;
    const title = (anyRec.name as string) || 'Thomson Local business';
    const phone = (anyRec.phone as string) || 'n/a';
    const town = (anyRec.town as string) || (anyRec.location as string) || '';
    const category = (anyRec.primaryCategory as string) || 'n/a';
    const website = (anyRec.website as string) || '';
    const url = (anyRec.profileUrl as string) || '';

    const facts = [
        `*Type:* ${record.featureType}`,
        `*Category:* ${category}`,
        `*Phone:* ${phone}`,
        town ? `*Town:* ${town}` : '',
        website ? `*Website:* ${website}` : '',
    ].filter(Boolean);

    const lines = [
        `:telephone_receiver: *${title}*`,
        facts.join('  •  '),
        url ? `<${url}|Open on Thomson Local>` : '',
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
