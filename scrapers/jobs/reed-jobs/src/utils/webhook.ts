import { gotScraping } from 'got-scraping';
import type { DatasetRecord, JobRecord, WebhookFormat } from '../types.js';

/** Best-effort webhook push — failures never stop the run or dataset writes. */

function slackPayload(record: JobRecord): Record<string, unknown> {
    const lines = [
        `:briefcase: *${record.title ?? 'Job'}* — ${record.company ?? 'Company'}`,
        `*Location:* ${record.location ?? 'n/a'}`,
        record.remoteWorkingOption ? `*Work style:* ${record.remoteWorkingOption}` : '',
        record.salary ? `*Salary:* ${record.salary}` : '',
        record.postedAt ? `*Posted:* ${record.postedAt}` : '',
        record.descriptionText ? `> ${record.descriptionText.slice(0, 280)}` : '',
        record.jobUrl ? `<${record.jobUrl}|View on Reed.co.uk>` : '',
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