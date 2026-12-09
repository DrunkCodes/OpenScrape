import { gotScraping } from 'got-scraping';
import type { DatasetRecord, WebhookFormat } from '../types.js';

function toSlackPayload(record: DatasetRecord): Record<string, unknown> {
    const title = record.title ?? 'Untitled job';
    const company = record.company ?? 'Unknown company';
    const location = record.location ?? 'Unknown location';
    return {
        text: `*${title}* @ ${company}\n${location}${record.jobUrl ? `\n<${record.jobUrl}|View job>` : ''}`,
    };
}

export async function sendWebhook(
    record: DatasetRecord,
    url: string,
    format: WebhookFormat,
    onError: (message: string) => void,
): Promise<void> {
    try {
        const body = format === 'slack' ? toSlackPayload(record) : record;
        await gotScraping({
            url,
            method: 'POST',
            json: body,
            timeout: { request: 15_000 },
            throwHttpErrors: false,
            retry: { limit: 0 },
        });
    } catch (error) {
        onError(`Webhook failed: ${(error as Error).message}`);
    }
}