import { gotScraping } from 'got-scraping';
import type { DatasetRecord, WebhookFormat } from '../types.js';
import { LogMessages } from './actorLog.js';

function slackPayload(record: DatasetRecord): Record<string, unknown> {
    const title = record.title ?? record.brand ?? record.sellerUsername ?? 'Grailed item';
    const price = record.price != null ? `${record.currency ?? ''} ${record.price}`.trim() : 'n/a';
    const brand = record.brand ?? 'n/a';
    const size = record.size ?? 'n/a';
    const condition = record.condition ?? 'n/a';
    const seller = record.sellerUsername ?? 'n/a';
    const likes = record.likes != null ? String(record.likes) : 'n/a';
    const url = record.url ?? '';

    const lines = [
        `:shirt: *${title}*`,
        `*Type:* ${record.featureType}  •  *Price:* ${price}  •  *Brand:* ${brand}  •  *Size:* ${size}`,
        `*Condition:* ${condition}  •  *Likes:* ${likes}  •  *Seller:* ${seller}`,
        url ? `<${url}|Open on Grailed>` : '',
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
        const json = format === 'slack' ? slackPayload(record) : (record as unknown as Record<string, unknown>);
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
