/**
 * Real-time classifieds alerts: every saved record can also be POSTed to a
 * user-supplied webhook (Slack, Discord, Zapier, Make, n8n, or a custom
 * pricing bot). Best-effort — failures never stop the run or dataset writes.
 */

import type { DatasetRecord, WebhookFormat } from '../types.js';
import { LogMessages } from './actorLog.js';

function slackPayload(record: DatasetRecord): Record<string, unknown> {
    const anyRec = record as unknown as Record<string, unknown>;
    const title = (anyRec.title as string) || (anyRec.store_name as string) || (anyRec.seller_name as string) || 'Leboncoin find';
    const price = anyRec.current_price != null ? `${anyRec.currency ?? 'EUR'} ${anyRec.current_price}`.trim() : 'n/a';
    const category = (anyRec.category_name as string) || null;
    const city = (anyRec.location_city as string) || null;
    const seller = (anyRec.seller_name as string) || 'n/a';
    const sellerType = (anyRec.seller_type as string) || null;
    const published = (anyRec.first_publication_date as string) || null;

    const facts = [
        `*Type:* ${record.featureType}`,
        `*Price:* ${price}`,
        category ? `*Category:* ${category}` : '',
        city ? `*City:* ${city}` : '',
        `*Seller:* ${seller}${sellerType ? ` (${sellerType})` : ''}`,
        published ? `*Published:* ${published}` : '',
    ].filter(Boolean);

    const lines = [
        `:department_store: *${title}*`,
        facts.join('  •  '),
        (anyRec.ad_url as string) || (anyRec.url as string)
            ? `<${(anyRec.ad_url as string) || (anyRec.url as string)}|Open on Leboncoin>`
            : '',
    ].filter(Boolean);

    return { text: lines.join('\n') };
}

/**
 * Smart alert filter for price-history watchlist runs. An unchanged ad is
 * good news, not news — only rows with an actual price move or a delisting
 * are POSTed, so the webhook channel stays quiet until something happens.
 * All rows still land in the dataset and the WATCHLIST export regardless.
 */
export function isAlertWorthy(record: DatasetRecord): boolean {
    if (record.featureType !== 'price_changed') return true;
    if (record.is_delisted === true) return true;
    if (record.previous_price == null || record.current_price == null) return true;
    return record.price_change != null && record.price_change !== 0;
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
