import { gotScraping } from 'got-scraping';
import type { PlaceRecord, WebhookFormat } from '../types.js';

function slackPayload(record: PlaceRecord): Record<string, unknown> {
    const lines = [
        `:round_pushpin: *${record.title || 'Business'}*`,
        `*Category:* ${record.category || 'n/a'}  •  *Rating:* ${record.rating ?? 'n/a'}`,
        record.phone ? `*Phone:* ${record.phone}` : '',
        record.website ? `*Website:* ${record.website}` : '',
        record.address || '',
        record.emails.length ? `*Emails:* ${record.emails.join(', ')}` : '',
        record.mapquestUrl ? `<${record.mapquestUrl}|View on MapQuest>` : '',
    ].filter(Boolean);
    return { text: lines.join('\n') };
}

/**
 * Best-effort real-time push of one record.
 *
 * Records are always written to the dataset first, so a failed webhook never
 * stops the run or loses data — it is only counted and reported in the run
 * summary. Returns true when the URL accepted the payload.
 */
export async function sendWebhook(
    record: PlaceRecord,
    url: string,
    format: WebhookFormat,
): Promise<boolean> {
    if (!url) return false;

    try {
        const json = format === 'slack' ? slackPayload(record) : record;
        const response = await gotScraping({
            url,
            method: 'POST',
            json,
            responseType: 'text',
            timeout: { request: 15_000 },
            retry: { limit: 1 },
            throwHttpErrors: false,
        });
        return (response.statusCode ?? 0) < 400;
    } catch {
        return false;
    }
}
