import { request } from 'undici';
import type { DatasetRecord, JobRecord, WebhookFormat } from '../types.js';

function slackPayload(record: JobRecord): Record<string, unknown> {
    const lines = [
        `:briefcase: *${record.title ?? 'Job opening'}* — ${record.company ?? record.companySlug ?? 'Company'}`,
        `*Location:* ${record.location ?? 'n/a'}`,
        record.department ? `*Department:* ${record.department}` : '',
        record.workplaceType ? `*Workplace:* ${record.workplaceType}` : '',
        record.postedAt ? `*Posted:* ${record.postedAt}` : '',
        record.descriptionText ? `> ${record.descriptionText.slice(0, 280)}` : '',
        record.jobUrl ? `<${record.jobUrl}|View job>` : '',
    ].filter(Boolean);
    return { text: lines.join('\n') };
}

export async function sendWebhook(
    record: DatasetRecord,
    url: string,
    format: WebhookFormat,
    log?: (message: string) => void,
): Promise<void> {
    if (!url) return;
    try {
        const json = format === 'slack' ? slackPayload(record) : record;
        const res = await request(url, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(json),
            headersTimeout: 15_000,
            bodyTimeout: 15_000,
        });
        await res.body.text().catch(() => '');
    } catch {
        log?.('Webhook delivery failed');
    }
}
