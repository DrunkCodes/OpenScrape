import { gotScraping } from 'got-scraping';
import type { BusinessRecord, DatasetRecord, WebhookFormat } from '../types.js';

function slackPayload(record: DatasetRecord): Record<string, unknown> {
    const b = record as BusinessRecord;
    const lines = [
        `:office: *${b.name ?? 'Business'}*`,
        `*Category:* ${b.primaryCategory ?? 'n/a'}${b.searchLocation ? `  •  *Location:* ${b.searchLocation}` : ''}`,
        b.fullAddress ? b.fullAddress : '',
        b.phone ? `*Phone:* ${b.phone}` : '',
        b.website ? `*Website:* ${b.website}` : '',
        b.email ? `*Email:* ${b.email}` : '',
        typeof b.ratingValue === 'number' ? `*Rating:* ${b.ratingValue}` : '',
        b.profileUrl ? `<${b.profileUrl}|View profile>` : '',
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
