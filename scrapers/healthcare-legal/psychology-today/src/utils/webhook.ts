import { gotScraping } from 'got-scraping';
import type { DatasetRecord, TherapistRecord, WebhookFormat } from '../types.js';

function slackPayload(record: DatasetRecord): Record<string, unknown> {
    const t = record as TherapistRecord;
    const lines = [
        `:stethoscope: *${t.name ?? 'Profile'}*`,
        `*Category:* ${t.category ?? 'n/a'}${t.specialty ? `  •  *Specialty:* ${t.specialty}` : ''}`,
        t.location ? t.location : '',
        t.phone ? `*Phone:* ${t.phone}` : '',
        t.website ? `*Website:* ${t.website}` : '',
        t.email ? `*Email:* ${t.email}` : '',
        t.profileUrl ? `<${t.profileUrl}|View profile>` : '',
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
