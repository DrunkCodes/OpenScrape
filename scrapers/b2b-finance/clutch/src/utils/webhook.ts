import { gotScraping } from 'got-scraping';
import type { CompanyRecord, DatasetRecord, WebhookFormat } from '../types.js';

/** Slack-friendly message payload built only from exported row fields. */
function slackPayload(record: DatasetRecord): Record<string, unknown> {
    const c = record as CompanyRecord;
    const lines = [
        `:office: *${c.name ?? 'Company'}*`,
        c.location ? `*Location:* ${c.location}` : '',
        c.services?.length ? `*Services:* ${c.services.slice(0, 4).join(', ')}` : '',
        c.hourlyRate ? `*Hourly rate:* ${c.hourlyRate}` : '',
        c.minProjectSize ? `*Min. project:* ${c.minProjectSize}` : '',
        c.employees ? `*Team size:* ${c.employees}` : '',
        c.rating ? `*Rating:* ${c.rating}${c.reviewCount ? ` (${c.reviewCount} reviews)` : ''}` : '',
        c.email ? `*Email:* ${c.email}` : '',
        c.website ? `*Website:* ${c.website}` : '',
        c.profileUrl ? `<${c.profileUrl}|View company>` : '',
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
