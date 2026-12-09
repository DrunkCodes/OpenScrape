import { gotScraping } from 'got-scraping';
import type { CompanyRecord, DatasetRecord, JobRecord, WebhookFormat } from '../types.js';

function slackPayload(record: DatasetRecord): Record<string, unknown> {
    if (record.recordType === 'job') {
        const job = record as JobRecord;
        const lines = [
            `:briefcase: *${job.title ?? 'Job'}*`,
            job.companyName
                ? `*Company:* ${job.companyName}${job.companyBatch ? ` (${job.companyBatch})` : ''}`
                : '',
            job.location ? `*Location:* ${job.location}` : '',
            job.salaryRange ?? job.salary ? `*Salary:* ${job.salaryRange ?? job.salary}` : '',
            job.jobType ? `*Type:* ${job.jobType}` : '',
            job.jobUrl ? `<${job.jobUrl}|View job>` : '',
        ].filter(Boolean);
        return { text: lines.join('\n') };
    }

    const company = record as CompanyRecord;
    const contact = [company.email, company.phone].filter(Boolean).join(' • ');
    const lines = [
        `:office: *${company.name ?? 'Company'}*`,
        company.batch ? `*Batch:* ${company.batch}` : '',
        company.tagline ?? company.description ? (company.tagline ?? company.description ?? '').slice(0, 200) : '',
        company.location ? `*Location:* ${company.location}` : '',
        company.teamSize != null ? `*Team size:* ${company.teamSize}` : '',
        contact ? `*Contact:* ${contact}` : '',
        company.website ? `*Website:* ${company.website}` : '',
        company.profileUrl ? `<${company.profileUrl}|Profile>` : '',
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
