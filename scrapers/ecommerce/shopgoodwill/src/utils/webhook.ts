import type { DatasetRecord, WebhookFormat } from '../types.js';
import { LogMessages } from './actorLog.js';

/** Extract a Slack-friendly headline from any record shape. */
function slackPayload(record: DatasetRecord): Record<string, unknown> {
    const anyRec = record as unknown as Record<string, unknown>;
    const title = (anyRec.title as string) || (anyRec.sellerName as string) || 'ShopGoodwill item';
    const price = anyRec.price != null ? `$${anyRec.price}` : anyRec.buyItNowPrice != null ? `$${anyRec.buyItNowPrice} BIN` : 'n/a';
    const brand = (anyRec.brand as string) || 'n/a';
    const seller = (anyRec.sellerName as string) || 'n/a';
    const url = (anyRec.url as string) || '';

    const lines = [
        `:shopping_bags: *${title}*`,
        `*Type:* ${record.featureType}  •  *Price:* ${price}  •  *Brand:* ${brand}`,
        `*Seller:* ${seller}`,
        url ? `<${url}|Open on ShopGoodwill>` : '',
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
        const payload = format === 'slack' ? slackPayload(record) : (record as unknown as Record<string, unknown>);
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 15_000);
        try {
            await fetch(url, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
                signal: controller.signal,
            });
        } finally {
            clearTimeout(timer);
        }
    } catch {
        log?.(LogMessages.webhookFailed);
    }
}
