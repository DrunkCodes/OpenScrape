/**
 * Webhook delivery. Each row is always saved to the dataset first — this is an
 * additional real-time push to the user's own URL.
 *
 * Payloads contain exactly the same fields as the dataset row: property data and,
 * when enabled, the listing-agent contact details. Nothing else is attached.
 */

import { gotScraping } from 'got-scraping';
import type { ListingRecord, WebhookFormat } from '../types.js';

function money(value: number | null): string {
    return value === null ? 'n/a' : `$${value.toLocaleString('en-US')}`;
}

/** Slack-friendly summary of one row. */
function slackPayload(record: ListingRecord): Record<string, unknown> {
    const lines = [
        `:house: *${record.address ?? 'Listing'}*`,
        `*Price:* ${money(record.price)}  •  *Beds:* ${record.beds ?? 'n/a'}  •  *Baths:* ${record.baths ?? 'n/a'}`,
        record.sqft ? `*Size:* ${record.sqft} sq ft` : '',
        record.status ? `*Status:* ${record.status}` : '',
        record.agentName ? `*Agent:* ${record.agentName}${record.brokerName ? ` (${record.brokerName})` : ''}` : '',
        record.agentPhone ? `*Agent phone:* ${record.agentPhone}` : '',
        record.officePhone ? `*Office phone:* ${record.officePhone}` : '',
        record.agentEmail ? `*Email:* ${record.agentEmail}` : '',
        record.url ? `<${record.url}|View listing>` : '',
    ].filter(Boolean);
    return { text: lines.join('\n') };
}

/** Best-effort delivery — a failure never stops the run or the dataset writes. */
export async function sendWebhook(
    record: ListingRecord,
    url: string,
    format: WebhookFormat,
    onFailure?: (message: string) => void,
): Promise<void> {
    if (!url) return;
    try {
        const payload: Record<string, unknown> =
            format === 'slack' ? slackPayload(record) : (record as unknown as Record<string, unknown>);
        await gotScraping({
            url,
            method: 'POST',
            json: payload,
            responseType: 'text',
            timeout: { request: 15_000 },
            retry: { limit: 1 },
            throwHttpErrors: false,
        });
    } catch {
        onFailure?.('Webhook delivery failed for this row — it is still saved to the dataset.');
    }
}
