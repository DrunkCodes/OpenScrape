import { request } from 'undici';
import type { DatasetRecord, WebhookFormat } from '../types.js';

function slackPayload(record: DatasetRecord): Record<string, unknown> {
    const lines = [
        `:briefcase: *${record.title ?? 'Job'}*`,
        record.company ? `*Employer:* ${record.company}` : '',
        record.location ? `*Location:* ${record.location}` : '',
        record.salary ? `*Salary:* ${record.salary}` : '',
        record.employmentType ? `*Type:* ${record.employmentType}` : '',
        record.jobUrl ? `<${record.jobUrl}|View job>` : '',
    ].filter(Boolean);
    return { text: lines.join('\n') };
}

/** Best-effort webhook delivery — failures never stop the run or dataset writes. */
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
            headersTimeout: 15_000,
            bodyTimeout: 15_000,
        });
    } catch {
        log?.('Webhook delivery failed');
    }
}
