import { gotScraping } from 'got-scraping';
import type { DatasetRecord, WebhookFormat } from '../types.js';

/**
 * Slack-friendly summary. Only the record's own output fields are used — the
 * payload never carries source-side structures or connection details.
 */
function slackPayload(record: DatasetRecord): Record<string, unknown> {
    const lines = [
        `:shopping_bags: *${record.name ?? record.storeName ?? 'Shopify Store'}*`,
        record.storeUrl ? `<${record.storeUrl}|Visit store>` : '',
        record.category ? `*Category:* ${record.category}` : '',
        record.country ? `*Country:* ${record.country}` : '',
        record.productsCount ? `*Products:* ${record.productsCount}` : '',
        record.email ? `*Email:* ${record.email}` : '',
        record.phone ? `*Phone:* ${record.phone}` : '',
        record.instagram ? `*Instagram:* ${record.instagram}` : '',
        record.facebook ? `*Facebook:* ${record.facebook}` : '',
        record.theme ? `*Theme:* ${record.theme}` : '',
        record.trueProductsCount ? `*Catalog:* ${record.trueProductsCount} products` : '',
        record.priceAvg != null ? `*Avg price:* ${record.priceAvg}` : '',
        record.bestSellers?.length ? `*Top seller:* ${record.bestSellers[0]?.title}` : '',
    ].filter(Boolean);
    return { text: lines.join('\n') };
}

/**
 * Best-effort webhook push — failures never stop the run or dataset writes.
 * Returns false when delivery failed so the caller can count it.
 */
export async function sendWebhook(
    record: DatasetRecord,
    url: string,
    format: WebhookFormat,
    log?: (message: string) => void,
): Promise<boolean> {
    if (!url) return true;
    try {
        const json = format === 'slack' ? slackPayload(record) : record;
        const response = await gotScraping({
            url,
            method: 'POST',
            json,
            responseType: 'text',
            timeout: { request: 15_000 },
            retry: { limit: 1 },
            throwHttpErrors: false,
        });
        const status = response.statusCode ?? 0;
        if (status >= 400 || status === 0) {
            log?.('Webhook delivery failed (the receiving service rejected the message).');
            return false;
        }
        return true;
    } catch {
        log?.('Webhook delivery failed (the receiving service could not be reached).');
        return false;
    }
}
