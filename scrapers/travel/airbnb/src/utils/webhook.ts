/**
 * Best-effort webhook delivery.
 *
 * The dataset is always written first; a webhook is an additional real-time
 * push. Failures never stop the run and are logged as a fixed sentence.
 */

import { gotScraping } from 'got-scraping';
import type { DatasetRecord, HostRecord, ListingRecord, WebhookFormat } from '../types.js';

function money(value: number | null, currency: string | null): string {
    if (value === null) return 'n/a';
    return `${currency ?? ''}${value}`.trim();
}

function slackPayload(record: DatasetRecord): Record<string, unknown> {
    if (record.type === 'host') {
        const host = record as HostRecord;
        const lines = [
            `:house: *Host* — ${host.hostName ?? 'Unknown host'}`,
            `*Listings:* ${host.listingCount}  •  *Superhost:* ${host.isSuperhost ? 'yes' : 'no'}`,
            host.markets.length ? `*Markets:* ${host.markets.slice(0, 3).join(', ')}` : '',
            host.hostUrl ? `<${host.hostUrl}|View profile>` : '',
        ].filter(Boolean);
        return { text: lines.join('\n') };
    }

    const listing = record as ListingRecord;
    const lines = [
        `:house_with_garden: *${listing.title}*`,
        `*Price:* ${money(listing.pricePerNight ?? listing.price, listing.currency)}  •  *Rating:* ${listing.rating ?? 'n/a'} (${listing.reviewCount ?? 0})`,
        listing.neighborhood ? `*Area:* ${listing.neighborhood}` : '',
        listing.roomType ? `*Type:* ${listing.roomType}` : '',
        listing.hostName ? `*Host:* ${listing.hostName}${listing.isSuperhost ? ' (Superhost)' : ''}` : '',
        listing.url ? `<${listing.url}|View listing>` : '',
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
        log?.('Webhook delivery failed for one record.');
    }
}
