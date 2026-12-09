import { gotScraping } from 'got-scraping';
import type { DatasetRecord, WebhookFormat } from '../types.js';

function slackPayload(record: DatasetRecord): Record<string, unknown> {
    const lines = [
        `:rocket: *${record.company}*`,
        `*Round:* ${record.stage ?? 'n/a'}  •  *Amount:* ${record.amountDisplay ?? 'n/a'}`,
        record.investors.length ? `*Investors:* ${record.investors.join(', ')}` : '',
        record.website ? `*Website:* ${record.website}` : '',
        record.email ? `*Email:* ${record.email}` : '',
        record.url ? `<${record.url}|Source coverage>` : '',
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
