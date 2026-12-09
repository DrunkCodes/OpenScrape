import type { DatasetRecord, WebhookFormat } from '../types.js';

function slackPayload(record: DatasetRecord): Record<string, unknown> {
    const rec = record as unknown as Record<string, unknown>;
    const title = (rec.name as string) || (rec.businessName as string) || 'Yellow Pages Canada business';
    const rating =
        rec.rating != null
            ? `${rec.rating}/5${rec.reviewCount != null ? ` (${rec.reviewCount} reviews)` : ''}`
            : 'n/a';
    const location =
        [rec.city, rec.province, rec.postalCode].filter(Boolean).join(' ') || (rec.location as string) || 'n/a';

    const lines = [
        `:telephone_receiver: *${title}*`,
        `*Rating:* ${rating}  •  *Location:* ${location}`,
        rec.phone ? `*Phone:* ${rec.phone}` : '',
        rec.website ? `*Website:* ${rec.website}` : '',
        Array.isArray(rec.emails) && (rec.emails as string[]).length ? `*Email:* ${(rec.emails as string[])[0]}` : '',
        Array.isArray(rec.categories) && (rec.categories as string[]).length
            ? `*Category:* ${(rec.categories as string[])[0]}`
            : '',
        (rec.listingUrl as string) || (rec.url as string)
            ? `<${(rec.listingUrl as string) || (rec.url as string)}|View listing>`
            : '',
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
        const payload = format === 'slack' ? slackPayload(record) : (record as unknown as Record<string, unknown>);
        const response = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(15_000),
        });
        // Drain the body so the connection can be reused
        await response.arrayBuffer().catch(() => undefined);
    } catch {
        log?.('Webhook delivery failed');
    }
}
