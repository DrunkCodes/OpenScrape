import type { BusinessRecord, DatasetRecord, WebhookFormat } from '../types.js';

function slackPayload(record: DatasetRecord): Record<string, unknown> {
    const rec = record as unknown as Record<string, unknown>;
    const title =
        (rec.name as string) || (rec.businessName as string) || 'Business listing';

    const lines = [
        `:office: *${title}*`,
        rec.category ? `*Category:* ${rec.category}` : '',
        rec.employees ? `*Employees:* ${rec.employees}` : '',
        rec.location || rec.city ? `*Location:* ${rec.location ?? rec.city}` : '',
        rec.phone ? `*Phone:* ${rec.phone}` : '',
        rec.website ? `*Website:* ${rec.website}` : '',
        Array.isArray(rec.emails) && (rec.emails as string[]).length
            ? `*Email:* ${(rec.emails as string[])[0]}`
            : '',
        rec.contactName ? `*Contact:* ${rec.contactName}${rec.contactTitle ? ` (${rec.contactTitle})` : ''}` : '',
        rec.reviewCount != null || rec.rating != null
            ? `*Rating:* ${rec.rating ?? 'n/a'}${rec.reviewCount != null ? ` (${rec.reviewCount} reviews)` : ''}`
            : '',
        rec.profileUrl || rec.url ? `<${rec.profileUrl ?? rec.url}|View listing>` : '',
    ].filter(Boolean);

    return { text: lines.join('\n') };
}

/**
 * Best-effort webhook push — failures never stop the run or dataset writes.
 * Every payload is the record itself: no internal collection details.
 */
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
        // Drain the body so the connection can be reused.
        await response.arrayBuffer().catch(() => undefined);
    } catch {
        log?.('Webhook delivery failed');
    }
}

export type { BusinessRecord };
