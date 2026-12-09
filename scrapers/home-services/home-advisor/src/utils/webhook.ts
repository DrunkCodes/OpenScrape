import { gotScraping } from 'got-scraping';
import type { DatasetRecord, WebhookFormat } from '../types.js';

function slackPayload(record: DatasetRecord): Record<string, unknown> {
    const lines = [
        `:hammer_and_wrench: *${record.name ?? 'Home-service pro'}*`,
        `*Category:* ${record.category ?? 'n/a'}  •  *Rating:* ${record.rating ?? 'n/a'}${record.reviewCount != null ? ` (${record.reviewCount} reviews)` : ''}`,
        record.phone ? `*Phone:* ${record.phone}` : '',
        record.location ? `*Location:* ${record.location}` : '',
        record.website ? `*Website:* ${record.website}` : '',
        record.email ? `*Email:* ${record.email}` : '',
        record.profileUrl ? `<${record.profileUrl}|View profile>` : '',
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
