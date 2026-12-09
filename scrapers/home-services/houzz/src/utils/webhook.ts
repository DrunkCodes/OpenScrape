import { gotScraping } from 'got-scraping';
import type { DatasetRecord, WebhookFormat } from '../types.js';

/**
 * Slack-friendly summary. Only the record's own output fields are used — the
 * payload never carries source-side structures or connection details.
 */
function slackPayload(record: DatasetRecord): Record<string, unknown> {
    if (record.featureType === 'reviews') {
        const lines = [
            `:speech_balloon: *Review* — ${record.proName ?? 'Professional'}`,
            `*Author:* ${record.authorName ?? 'Anonymous'}`,
            record.text ? `> ${record.text.slice(0, 280)}` : '',
            record.profileUrl ? `<${record.profileUrl}|View profile>` : '',
        ].filter(Boolean);
        return { text: lines.join('\n') };
    }

    const lines = [
        `:house: *${record.name ?? 'Professional'}*`,
        `*Category:* ${record.category ?? 'n/a'}  •  *Rating:* ${record.rating ?? 'n/a'} (${record.reviewCount ?? 0} reviews)`,
        record.phone ? `*Phone:* ${record.phone}` : '',
        record.email ? `*Email:* ${record.email}` : '',
        record.website ? `*Website:* ${record.website}` : '',
        record.location ? record.location : '',
        record.profileUrl ? `<${record.profileUrl}|View profile>` : '',
    ].filter(Boolean);
    return { text: lines.join('\n') };
}

/**
 * Best-effort webhook push — failures never stop the run or dataset writes.
 * Returns false when delivery failed so the caller can count it.
 */
export async function sendWebhook(
    record: DatasetRecord,
    url: string,
    format: WebhookFormat,
    log?: (message: string) => void,
): Promise<boolean> {
    if (!url) return true;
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
        const status = response.statusCode ?? 0;
        if (status >= 400 || status === 0) {
            log?.('Webhook delivery failed (the receiving endpoint rejected the request).');
            return false;
        }
        return true;
    } catch {
        log?.('Webhook delivery failed (the receiving endpoint could not be reached).');
        return false;
    }
}
