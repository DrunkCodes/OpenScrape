import type { DatasetRecord, WebhookFormat } from '../types.js';

/** A Slack-ready message for one record. */
function slackPayload(record: DatasetRecord): Record<string, unknown> {
    if (record.type === 'review') {
        const stars = record.rating != null ? ` (${record.rating}/5)` : '';
        const lines = [
            `:star: *${record.proName}* — new review${stars}`,
            record.author ? `*Reviewer:* ${record.author}` : '',
            record.dateText ? `*Date:* ${record.dateText}` : '',
            record.projectCost ? `*Project cost:* ${record.projectCost}` : '',
            record.verified ? '*Verified review*' : '',
            record.body ? `\n> ${String(record.body).slice(0, 500)}` : '',
            record.profileUrl ? `<${record.profileUrl}|View business>` : '',
        ].filter(Boolean);
        return { text: lines.join('\n') };
    }

    const location = record.location || [record.city, record.state].filter(Boolean).join(', ');
    const lines = [
        `:hammer_and_wrench: *${record.name}*`,
        record.categoryLabel || record.category ? `*Trade:* ${record.categoryLabel || record.category}` : '',
        `*Rating:* ${record.rating ?? 'n/a'}${record.reviewCount != null ? ` (${record.reviewCount} reviews)` : ''}`,
        location ? `*Location:* ${location}` : '',
        record.phone ? `*Phone:* ${record.phone}` : '',
        record.website ? `*Website:* ${record.website}` : '',
        record.email ? `*Email:* ${record.email}` : '',
        record.services?.length ? `*Services:* ${record.services.slice(0, 3).join(', ')}` : '',
        record.profileUrl ? `<${record.profileUrl}|View profile>` : '',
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
        // Drain the body so the connection can be reused.
        await response.arrayBuffer().catch(() => undefined);
    } catch {
        log?.('Webhook delivery failed');
    }
}
