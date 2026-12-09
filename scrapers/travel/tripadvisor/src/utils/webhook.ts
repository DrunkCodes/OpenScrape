import { gotScraping } from 'got-scraping';
import type { BusinessRecord, DatasetRecord, WebhookFormat } from '../types.js';

function slackPayload(record: DatasetRecord): Record<string, unknown> {
    if (record.featureType === 'review') {
        const lines = [
            `:star: *Review* — ${record.businessName ?? 'Business'}`,
            `*Rating:* ${record.rating ?? 'n/a'}  •  *Author:* ${record.author ?? 'Anonymous'}`,
            record.text ? `> ${record.text.slice(0, 280)}` : '',
            record.businessUrl ? `<${record.businessUrl}|View on Tripadvisor>` : '',
        ].filter(Boolean);
        return { text: lines.join('\n') };
    }

    const place = record as BusinessRecord;
    const lines = [
        `:round_pushpin: *${place.name ?? 'Business'}*`,
        `*Category:* ${place.category ?? 'n/a'}  •  *Rating:* ${place.rating ?? 'n/a'}`,
        place.telephone ? `*Phone:* ${place.telephone}` : '',
        place.email ? `*Email:* ${place.email}` : '',
        place.address ? place.address : '',
        place.url ? `<${place.url}|Tripadvisor>` : '',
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
