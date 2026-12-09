import { gotScraping } from 'got-scraping';
import type { DatasetRecord, JobRecord, WebhookFormat } from '../types.js';

function slackPayload(record: DatasetRecord): Record<string, unknown> {
    const job = record as JobRecord;
    const lines = [
        `:briefcase: *${job.title ?? 'Job listing'}*`,
        `*Company:* ${job.company ?? 'n/a'}${job.companyRating != null ? ` (${job.companyRating}★)` : ''}`,
        `*Location:* ${job.location ?? 'n/a'}${job.isRemote ? ' · Remote' : ''}`,
        job.salary ? `*Salary:* ${job.salary}${job.salarySource ? ` (${job.salarySource})` : ''}` : '',
        job.postedTimeAgo ? `*Posted:* ${job.postedTimeAgo}` : '',
        job.easyApply ? '*Easy Apply:* Yes' : '',
        job.jobUrl ? `<${job.jobUrl}|View on Glassdoor>` : '',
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