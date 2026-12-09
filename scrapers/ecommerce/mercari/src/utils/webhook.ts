import { gotScraping } from 'got-scraping';
import type { DatasetRecord, WebhookFormat } from '../types.js';
import { LogMessages } from './actorLog.js';

function slackPayload(record: DatasetRecord): Record<string, unknown> {
    const anyRec = record as unknown as Record<string, unknown>;
    const title = (anyRec.title as string) || (anyRec.seller_username as string) || 'Mercari find';
    const price = anyRec.current_price != null ? `$${anyRec.current_price}` : 'n/a';
    const brand = (anyRec.brand as string) || 'n/a';
    const condition = (anyRec.condition as string) || 'n/a';
    const seller = (anyRec.seller_username as string) || 'n/a';
    const url = (anyRec.url as string) || '';

    const lines = [
        `:shopping_bags: *${title}*`,
        `*Type:* ${record.featureType}  •  *Price:* ${price}  •  *Brand:* ${brand}  •  *Condition:* ${condition}`,
        `*Seller:* ${seller}`,
        url ? `<${url}|Open on Mercari>` : '',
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
        const json = format === 'slack' ? slackPayload(record) : record;
        await gotScraping({
            url,
            method: 'POST',
            json,
            responseType: 'text',
            timeout: { request: 15_000 },
            retry: { limit: 1 },
            throwHttpErrors: false,
        });
    } catch {
        log?.(LogMessages.webhookFailed);
    }
}
