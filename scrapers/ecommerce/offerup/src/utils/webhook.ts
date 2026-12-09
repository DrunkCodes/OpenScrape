/**
 * Real-time resale alerts: every saved record can also be POSTed to a
 * user-supplied webhook (Slack, Discord, Zapier, Make, n8n, or a custom
 * pricing bot). Best-effort — failures never stop the run or dataset writes.
 */

import type { DatasetRecord, WebhookFormat } from '../types.js';
import { LogMessages } from './actorLog.js';

function slackPayload(record: DatasetRecord): Record<string, unknown> {
    const anyRec = record as unknown as Record<string, unknown>;
    const title = (anyRec.title as string) || (anyRec.seller_username as string) || (anyRec.seller_id as string) || 'OfferUp find';
    const price = anyRec.current_price != null ? `${anyRec.currency ?? ''} ${anyRec.current_price}`.trim() : 'n/a';
    const original = anyRec.original_price != null ? `${anyRec.currency ?? ''} ${anyRec.original_price}`.trim() : null;
    const condition = (anyRec.condition as string) || (anyRec.condition_text as string) || null;
    const area = (anyRec.local_area as string) || null;
    const brand = (anyRec.brand as string) || null;
    const size = (anyRec.size as string) || null;
    const seller = (anyRec.seller_id as string) || (anyRec.seller_username as string) || null;
    const views = anyRec.views_count != null ? `${anyRec.views_count} views` : null;
    const url = (anyRec.item_url as string) || (anyRec.url as string) || '';

    const facts = [
        `*Type:* ${record.featureType}`,
        `*Price:* ${price}${original ? ` (was ${original})` : ''}`,
        brand ? `*Brand:* ${brand}` : '',
        size ? `*Size:* ${size}` : '',
        condition ? `*Condition:* ${condition}` : '',
        area ? `*Area:* ${area}` : '',
        seller ? `*Seller:* ${seller}` : '',
        views,
    ].filter(Boolean);

    const lines = [
        `:shopping_bags: *${title}*`,
        facts.join('  •  '),
        url ? `<${url}|Open on OfferUp>` : '',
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
