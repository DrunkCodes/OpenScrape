/**
 * Real-time review alerts: every saved record can also be POSTed to a
 * user-supplied webhook (Slack, Discord, Zapier, Make, n8n, or a custom
 * research bot). Best-effort — failures never stop the run or dataset writes.
 */

import type { DatasetRecord, WebhookFormat } from '../types.js';
import { LogMessages } from './actorLog.js';

function slackPayload(record: DatasetRecord): Record<string, unknown> {
    const anyRec = record as unknown as Record<string, unknown>;
    const title = (anyRec.title as string) || (anyRec.product_name as string) || 'Local.com find';
    const product = (anyRec.product_name as string) || '';
    const category = (anyRec.category as string) || 'n/a';
    const score = anyRec.score != null ? `★ ${anyRec.score}/10` : null;
    const pageType = (anyRec.page_type as string) || (anyRec.pageType as string) || '';
    const url = (anyRec.page_url as string) || (anyRec.url as string) || '';

    const facts = [
        `*Type:* ${record.featureType}${pageType ? ` (${pageType})` : ''}`,
        product && product !== title ? `*Product:* ${product}` : null,
        `*Category:* ${category}`,
        score,
    ].filter(Boolean);

    const lines = [
        `:star: *${title}*`,
        facts.join('  •  '),
        url ? `<${url}|Open on Local.com>` : '',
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
