import { gotScraping } from 'got-scraping';
import type { DatasetRecord, ProRecord, WebhookFormat } from '../types.js';

function slackPayload(record: DatasetRecord): Record<string, unknown> {
    const r = record as ProRecord;
    const lines = [
        `:briefcase: *${r.name ?? 'Professional'}*`,
        `*Category:* ${r.category ?? 'n/a'}${r.city ? `  •  *Location:* ${r.city}` : ''}`,
        r.rating ? `*Rating:* ${r.rating}★${r.reviewCount ? ` (${r.reviewCount} reviews)` : ''}` : '',
        r.website ? `*Website:* ${r.website}` : '',
        r.email ? `*Email:* ${r.email}` : '',
        r.profileUrl ? `<${r.profileUrl}|View profile>` : '',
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
