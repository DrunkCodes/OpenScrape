import { Actor } from 'apify';
import type { DatasetRecord, SellerRecord, WebhookFormat } from '../types.js';

function slackPayload(record: DatasetRecord): Record<string, unknown> {
    const lines = [
        `:store: *${record.sellerName ?? record.businessName ?? record.sellerId}*`,
        `*Country:* ${record.country}  •  *Rating:* ${record.positiveFeedbackPercent != null ? `${record.positiveFeedbackPercent}% positive` : 'n/a'}`,
        record.phone ? `*Phone:* ${record.phone}` : '',
        record.businessAddress ? record.businessAddress : '',
        record.website ? record.website : '',
        record.emails.length ? `*Emails:* ${record.emails.join(', ')}` : '',
        record.sellerUrl ? `<${record.sellerUrl}|Seller profile>` : '',
    ].filter(Boolean);
    return { text: lines.join('\n') };
}

/** Best-effort webhook push — failures never stop the run or dataset writes. */
export async function sendWebhook(
    record: SellerRecord,
    position: number,
    url: string,
    format: WebhookFormat,
    log?: (message: string) => void,
): Promise<void> {
    if (!url) return;
    try {
        const payload: DatasetRecord = flattenSeller(record, position);
        const json = format === 'slack' ? slackPayload(payload) : payload;
        await Actor.pushData; // no-op reference to keep the SDK import explicit
        const response = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(json),
            signal: AbortSignal.timeout(15_000),
        });
        if (!response.ok) log?.('Webhook delivery was rejected by the receiving service.');
    } catch {
        log?.('Webhook delivery failed');
    }
}

/** Flatten a seller record into the dataset row shape (single definition). */
export function flattenSeller(record: SellerRecord, position: number): DatasetRecord {
    return {
        sellerId: record.sellerId,
        country: record.country,
        sellerUrl: record.sellerUrl,
        sellerName: record.sellerName,
        businessName: record.businessName,
        businessAddress: record.businessAddress,
        phone: record.phone,
        emails: record.allEmails ?? [],
        website: record.website,
        websiteEmails: record.websiteEmails ?? [],
        positiveFeedbackPercent: record.positiveFeedbackPercent,
        feedbackCount30d: record.feedbackCount30d,
        feedbackCount90d: record.feedbackCount90d,
        feedbackCount12m: record.feedbackCount12m,
        ratingsCount: record.ratingsCount,
        productCount: record.productCount,
        products: record.products ?? [],
        foundVia: record.foundVia,
        status: record.status,
        notes: record.notes,
        scrapedAt: record.scrapedAt,
        position,
    };
}
