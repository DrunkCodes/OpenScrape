import { request } from 'undici';
import type { BusinessRecord, DatasetRecord, WebhookFormat } from '../types.js';

function slackPayload(record: DatasetRecord): Record<string, unknown> {
    const b = record as BusinessRecord;
    const lines = [
        `:office: *${b.name ?? 'Business'}*`,
        `*Category:* ${b.category ?? 'n/a'}`,
        b.location ? b.location : '',
        b.phone ? `*Phone:* ${b.phone}` : '',
        b.website ? `*Website:* ${b.website}` : '',
        b.email ? `*Email:* ${b.email}` : '',
        b.rating ? `*Rating:* ${b.rating}${b.reviewCount ? ` (${b.reviewCount} reviews)` : ''}` : '',
        b.profileUrl ? `<${b.profileUrl}|View listing>` : '',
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
        await request(url, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(json),
            bodyTimeout: 15_000,
            headersTimeout: 15_000,
        });
    } catch {
        log?.('Webhook delivery failed');
    }
}
