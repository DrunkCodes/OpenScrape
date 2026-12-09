import { fetch, type Dispatcher } from 'undici';
import type { DatasetRecord, JobRecord, WebhookFormat } from '../types.js';

function slackPayload(record: DatasetRecord): Record<string, unknown> {
    const job = record as JobRecord;
    const lines = [
        `:briefcase: *${job.title ?? 'Remote job'}*`,
        job.companyName ? `*Company:* ${job.companyName}` : '',
        job.category ? `*Category:* ${job.category}` : '',
        job.location ? `*Location:* ${job.location}` : '',
        job.tags.length ? `*Tags:* ${job.tags.join(', ')}` : '',
        job.applyUrl ? `<${job.applyUrl}|Apply now>` : job.jobUrl ? `<${job.jobUrl}|View job>` : '',
    ].filter(Boolean);
    return { text: lines.join('\n') };
}

/** Best-effort webhook delivery — failures never stop the run or dataset writes. */
export async function sendWebhook(
    record: DatasetRecord,
    url: string,
    format: WebhookFormat,
    log?: (message: string) => void,
    dispatcher?: Dispatcher,
): Promise<void> {
    if (!url) return;
    try {
        const json = format === 'slack' ? slackPayload(record) : record;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 15_000);
        try {
            await fetch(url, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(json),
                signal: controller.signal,
                ...(dispatcher ? { dispatcher } : {}),
            });
        } finally {
            clearTimeout(timer);
        }
    } catch {
        log?.('Webhook delivery failed');
    }
}
