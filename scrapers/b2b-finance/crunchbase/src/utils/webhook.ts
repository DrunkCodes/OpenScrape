import { gotScraping } from 'got-scraping';
import type { FundingRecord, WebhookFormat } from '../types.js';

function slackPayload(record: FundingRecord): Record<string, unknown> {
    const lines = [
        `:moneybag: *${record.company}*`,
        record.stage || record.amountDisplay
            ? `*Round:* ${record.stage ?? 'n/a'}  •  *Amount:* ${record.amountDisplay ?? 'n/a'}`
            : '',
        record.investors?.length ? `*Investors:* ${record.investors.join(', ')}` : '',
        record.email ? `*Email:* ${record.email}` : '',
        record.phone ? `*Phone:* ${record.phone}` : '',
        record.website || record.url ? record.website || record.url : '',
    ].filter(Boolean);
    return { text: lines.join('\n') };
}

/** Best-effort webhook push — failures never stop the run or dataset writes. */
export async function sendWebhook(
    record: FundingRecord,
    url: string,
    format: WebhookFormat,
    log?: (message: string) => void,
): Promise<void> {
    if (!url) return;
    try {
        const json = format === 'slack' ? slackPayload(record) : (record as unknown as Record<string, unknown>);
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
