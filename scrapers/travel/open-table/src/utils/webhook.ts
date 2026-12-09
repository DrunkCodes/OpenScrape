import { gotScraping } from 'got-scraping';
import type { DatasetRecord, WebhookFormat } from '../types.js';

function slackPayload(record: DatasetRecord): Record<string, unknown> {
    const price = record.priceRange ?? record.priceBandName ?? '';
    const lines = [
        `:fork_and_knife: *${record.name ?? 'Restaurant'}*`,
        `*Cuisine:* ${record.primaryCuisine ?? 'n/a'}  •  *Rating:* ${record.rating ?? 'n/a'}  •  *Price:* ${price || 'n/a'}`,
        record.phoneNumber ? `*Phone:* ${record.phoneNumber}` : '',
        record.email ? `*Email:* ${record.email}` : '',
        record.website ? `*Website:* ${record.website}` : '',
        [record.addressLine1, record.city, record.state, record.postCode].filter(Boolean).join(', '),
        record.url ? `<${record.url}|View on OpenTable>` : '',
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
        log?.('Webhook delivery failed');
    }
}
