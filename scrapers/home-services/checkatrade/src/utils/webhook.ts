import { gotScraping } from 'got-scraping';
import type { DatasetRecord, WebhookFormat } from '../types.js';

function slackPayload(record: DatasetRecord): Record<string, unknown> {
    const lines = [
        `:wrench: *${record.name ?? 'Checkatrade business'}*`,
        `*Trade:* ${record.primaryCategory ?? record.searchTrade ?? 'n/a'}  •  *Score:* ${record.score ?? 'n/a'}${record.reviewCount != null ? ` /10 (${record.reviewCount} reviews)` : ''}`,
        record.phone ? `*Phone:* ${record.phone}` : '',
        record.location ? `*Area:* ${record.location}` : '',
        record.website ? `*Website:* ${record.website}` : '',
        record.email ? `*Email:* ${record.email}` : '',
        record.memberSince ? `*Member since:* ${record.memberSince}` : '',
        record.profileUrl ? `<${record.profileUrl}|View profile>` : '',
    ].filter(Boolean);
    return { text: lines.join('\n') };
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
