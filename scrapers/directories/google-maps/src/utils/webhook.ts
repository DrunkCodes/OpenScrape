import { gotScraping } from 'got-scraping';
import type { DatasetRecord, PlaceRecord, ReviewRecord, WebhookFormat } from '../types.js';

function slackPayload(record: DatasetRecord): Record<string, unknown> {
    if (record.featureType === 'review') {
        const review = record as ReviewRecord;
        const lines = [
            `:star: *Review* — ${review.placeTitle ?? 'Place'}`,
            `*Rating:* ${review.rating ?? 'n/a'}  •  *Author:* ${review.authorName ?? 'Anonymous'}`,
            review.text ? `> ${review.text.slice(0, 280)}` : '',
            review.placeUrl ? `<${review.placeUrl}|View on Maps>` : '',
        ].filter(Boolean);
        return { text: lines.join('\n') };
    }

    const place = record as PlaceRecord;
    const lines = [
        `:round_pushpin: *${place.title ?? 'Business'}*`,
        `*Category:* ${place.category ?? 'n/a'}  •  *Rating:* ${place.rating ?? 'n/a'}`,
        place.phone ? `*Phone:* ${place.phone}` : '',
        place.address ? place.address : '',
        place.placeUrl ? `<${place.placeUrl}|Google Maps>` : '',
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