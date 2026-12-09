import { gotScraping } from 'got-scraping';
import type { DatasetRecord, JobRecord, PersonRecord, WebhookFormat } from '../types.js';

function slackPayload(record: DatasetRecord): Record<string, unknown> {
    if (record.recordType === 'job') {
        const job = record as JobRecord;
        const lines = [
            `:briefcase: *${job.title ?? 'Job'}*`,
            job.companyName ? `*Company:* ${job.companyName}` : '',
            job.location ? `*Location:* ${job.location}` : '',
            job.salary ? `*Salary:* ${job.salary}` : '',
            job.workplaceType ? `*Workplace:* ${job.workplaceType}` : '',
            job.jobUrl ? `<${job.jobUrl}|View job>` : '',
        ].filter(Boolean);
        return { text: lines.join('\n') };
    }

    if (record.recordType === 'person') {
        const person = record as PersonRecord;
        const lines = [
            `:bust_in_silhouette: *${person.name ?? 'Person'}*`,
            person.title ? `*Title:* ${person.title}` : '',
            person.linkedinUrl ? `<${person.linkedinUrl}|LinkedIn>` : '',
            person.profileUrl ? `<${person.profileUrl}|Profile>` : '',
        ].filter(Boolean);
        return { text: lines.join('\n') };
    }

    const company = record;
    const contact = [company.email, company.phone].filter(Boolean).join(' • ');
    const lines = [
        `:office: *${company.name ?? 'Company'}*`,
        company.description ? company.description.slice(0, 200) : '',
        company.location ? `*Location:* ${company.location}` : '',
        company.companySize ? `*Size:* ${company.companySize}` : '',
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
