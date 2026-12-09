import { fetch as undiciFetch } from 'undici';
import type { CompanyRecord, DatasetRecord, ReviewRecord, WebhookFormat } from '../types.js';

function isReview(record: DatasetRecord): record is ReviewRecord {
    return record.type === 'review';
}

function slackPayload(record: DatasetRecord): Record<string, unknown> {
    const lines = isReview(record)
        ? [
              `:star: *${record.rating ?? 'n/a'}/5 — ${record.companyName ?? record.companyDomain ?? 'Trustpilot review'}*`,
              record.title ? `*${record.title}*` : '',
              record.text ? record.text.slice(0, 600) : '',
              record.author ? `*Reviewer:* ${record.author}${record.authorCountryCode ? ` (${record.authorCountryCode})` : ''}` : '',
              record.date ? `*Published:* ${record.date}` : '',
              record.companyUrl ? `<${record.companyUrl}|View company>` : '',
          ]
        : [
              `:office: *${(record as CompanyRecord).name ?? 'Trustpilot company'}*`,
              `*Rating:* ${(record as CompanyRecord).rating ?? 'n/a'}/5  •  *Reviews:* ${(record as CompanyRecord).reviewCount ?? 'n/a'}`,
              (record as CompanyRecord).primaryCategory ? `*Category:* ${(record as CompanyRecord).primaryCategory}` : '',
              (record as CompanyRecord).website ? `*Website:* ${(record as CompanyRecord).website}` : '',
              (record as CompanyRecord).email ? `*Email:* ${(record as CompanyRecord).email}` : '',
              (record as CompanyRecord).phone ? `*Phone:* ${(record as CompanyRecord).phone}` : '',
              (record as CompanyRecord).city ? `*Location:* ${[(record as CompanyRecord).city, (record as CompanyRecord).country].filter(Boolean).join(', ')}` : '',
              (record as CompanyRecord).profileUrl ? `<${(record as CompanyRecord).profileUrl}|View profile>` : '',
          ];
    return { text: lines.filter(Boolean).join('\n') };
}

/**
 * Best-effort webhook push — delivery failures never stop the run and never
 * affect dataset writes. Only the published record fields are sent; internal
 * run details are never included.
 */
export async function sendWebhook(
    record: DatasetRecord,
    url: string,
    format: WebhookFormat,
    log?: (message: string) => void,
): Promise<void> {
    if (!url) return;
    try {
        const json = format === 'slack' ? slackPayload(record) : record;
        await undiciFetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(json),
            signal: AbortSignal.timeout(15_000),
        });
    } catch {
        log?.('Webhook delivery failed');
    }
}
