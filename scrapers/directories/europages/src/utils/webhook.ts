import type { DatasetRecord, WebhookFormat } from '../types.js';

/** A Slack-ready message for one company record. */
function slackPayload(record: DatasetRecord): Record<string, unknown> {
    const rec = record as unknown as Record<string, unknown>;
    const title = (rec.name as string) || 'Europages company';
    const location =
        [rec.city, rec.country].filter(Boolean).join(', ') ||
        (rec.location as string) ||
        (rec.country as string) ||
        'n/a';
    const categories = Array.isArray(rec.categories) ? (rec.categories as string[]) : [];
    const products = Array.isArray(rec.products) ? (rec.products as string[]) : [];

    const lines = [
        `:factory: *${title}*`,
        `*Location:* ${location}`,
        Array.isArray(rec.supplierTypes) && (rec.supplierTypes as string[]).length
            ? `*Supplier type:* ${(rec.supplierTypes as string[]).join(', ')}`
            : '',
        rec.phone ? `*Phone:* ${rec.phone}` : '',
        rec.website ? `*Website:* ${rec.website}` : '',
        Array.isArray(rec.emails) && (rec.emails as string[]).length ? `*Email:* ${(rec.emails as string[])[0]}` : '',
        categories.length ? `*Categories:* ${categories.slice(0, 5).join(', ')}` : '',
        !categories.length && products.length ? `*Products:* ${products.slice(0, 3).join(', ')}` : '',
        (rec.companyUrl as string) || (rec.url as string)
            ? `<${(rec.companyUrl as string) || (rec.url as string)}|View company>`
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
