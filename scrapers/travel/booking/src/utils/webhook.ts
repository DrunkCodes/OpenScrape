import { gotScraping } from 'got-scraping';
import type { DatasetRecord, DestinationRecord, PropertyRecord, WebhookFormat } from '../types.js';

function slackPayload(record: DatasetRecord): Record<string, unknown> {
    if (record.featureType === 'destination') {
        const destination = record as DestinationRecord;
        const lines = [
            `:round_pushpin: *${destination.name ?? 'Destination'}*`,
            destination.type ? `*Type:* ${destination.type}` : '',
            destination.hotelsCount !== null && destination.hotelsCount !== undefined
                ? `*Properties:* ${destination.hotelsCount}`
                : '',
            destination.url ? `<${destination.url}|View destination>` : '',
        ].filter(Boolean);
        return { text: lines.join('\n') };
    }

    const property = record as PropertyRecord;
    const location = [property.city, property.countryCode].filter(Boolean).join(', ');
    const lines = [
        `:hotel: *${property.name ?? 'Property'}*`,
        property.starRating !== null && property.starRating !== undefined
            ? `*Stars:* ${property.starRating}`
            : '',
        property.reviewScore !== null && property.reviewScore !== undefined
            ? `*Rating:* ${property.reviewScore} (${property.reviewCount ?? 0} reviews)`
            : '',
        property.priceDisplay ? `*From:* ${property.priceDisplay}` : '',
        location,
        property.url ? `<${property.url}|View property>` : '',
        property.searchDestination ? `_Destination: ${property.searchDestination}_` : '',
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
