import { gotScraping } from 'got-scraping';
import type { DatasetRecord, WebhookFormat } from '../types.js';

function slackPayload(record: DatasetRecord): Record<string, unknown> {
    const lines = [
        `:stethoscope: *${record.name ?? 'Provider'}*`,
        `*Specialty:* ${record.specialty ?? 'n/a'}  •  *Rating:* ${record.overallRating ?? 'n/a'}`,
        record.phone ? `*Phone:* ${record.phone}` : '',
        record.location ? record.location : '',
        record.providerUrl ? `<${record.providerUrl}|View profile>` : '',
    ].filter(Boolean);
    return { text: lines.join('\n') };
}

/**
 * Best-effort webhook push — failures never stop the run or dataset writes.
 * Returns false when delivery failed (caller counts it for the run summary).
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
