import { gotScraping } from 'got-scraping';
import type { DatasetRecord, WebhookFormat } from '../types.js';

function slackPayload(record: DatasetRecord): Record<string, unknown> {
    const lines = [
        `:fork_and_knife: *${record.name ?? 'Venue'}*`,
        `*Cuisine:* ${record.cuisine ?? 'n/a'}  •  *Rating:* ${record.rating ?? 'n/a'}  •  *Price:* ${record.priceRange ?? 'n/a'}`,
        record.neighborhood || record.city
            ? [record.neighborhood, record.city, record.region].filter(Boolean).join(', ')
            : '',
        record.collections.length ? `*Lists:* ${record.collections.slice(0, 6).join(', ')}` : '',
        record.url ? `<${record.url}|View on Resy>` : '',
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
