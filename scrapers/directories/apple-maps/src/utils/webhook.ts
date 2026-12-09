import type { PlaceRecord, WebhookFormat } from '../types.js';
import { LogMessages } from './actorLog.js';

function slackPayload(record: PlaceRecord): Record<string, unknown> {
    const title = record.name || 'Apple Maps place';
    const category = record.category || 'Local Business';
    const address = record.address || record.city || 'n/a';
    const phone = record.phone ? `*Phone:* ${record.phone}` : '';
    const rating = record.rating != null ? `*Rating:* ${record.rating}${record.ratingProvider ? ` (${record.ratingProvider})` : ''}` : '';
    const website = record.website ? `<${record.website}|Website>` : '';
    const url = record.appleMapsUrl ? `<${record.appleMapsUrl}|Open on Apple Maps>` : '';

    const facts = [
        `*Category:* ${category}`,
        `*Address:* ${address}`,
        phone,
        rating,
        website,
    ].filter(Boolean);

    const lines = [
        `:round_pushpin: *${title}*`,
        facts.join('  •  '),
        url,
    ].filter(Boolean);

    return { text: lines.join('\n') };
}

export async function sendWebhook(
    record: PlaceRecord,
    url: string,
    format: WebhookFormat,
    log?: (message: string) => void,
): Promise<boolean> {
    if (!url) return false;
    try {
        const payload = format === 'slack' ? slackPayload(record) : record;
        const response = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(15_000),
        });
        await response.arrayBuffer().catch(() => undefined);
        return response.ok;
    } catch {
        log?.(LogMessages.webhookFailed);
        return false;
    }
}
