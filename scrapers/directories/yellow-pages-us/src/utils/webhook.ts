/**
 * Real-time lead alerts: every saved record can also be POSTed to a
 * user-supplied webhook (Slack, Discord, Zapier, Make, n8n, or a CRM).
 * Best-effort — failures never stop the run or dataset writes.
 */

import type { DatasetRecord, WebhookFormat } from '../types.js';
import { LogMessages } from './actorLog.js';

function slackPayload(record: DatasetRecord): Record<string, unknown> {
    const anyRec = record as unknown as Record<string, unknown>;

    if (record.featureType === 'business_reviews') {
        const stars = anyRec.rating != null ? `${anyRec.rating}★` : 'n/a';
        const lines = [
            `:star: *New review — ${anyRec.business_name ?? 'business'}*`,
            `*Rating:* ${stars}${anyRec.date ? `  •  *Date:* ${anyRec.date}` : ''}${anyRec.author ? `  •  *By:* ${anyRec.author}` : ''}`,
            typeof anyRec.text === 'string' && anyRec.text ? `> ${anyRec.text.slice(0, 280)}` : '',
            anyRec.url ? `<${anyRec.url}|Open on YellowPages>` : '',
        ].filter(Boolean);
        return { text: lines.join('\n') };
    }

    const name = (anyRec.business_name as string) || 'Business';
    const phone = (anyRec.phone as string) || 'n/a';
    const website = (anyRec.website as string) || null;
    const email = (anyRec.email as string) || null;
    const address = (anyRec.address_full as string) || null;
    const category = (anyRec.primary_category as string) || null;
    const rating = anyRec.rating != null ? `${anyRec.rating}★` : null;
    const reviews = anyRec.review_count != null ? `${anyRec.review_count} review(s)` : null;

    const facts = [
        `*Phone:* ${phone}`,
        email ? `*Email:* ${email}` : '',
        website ? `*Website:* ${website}` : '',
        address ? `*Address:* ${address}` : '',
        category ? `*Category:* ${category}` : '',
        rating ? `*Rating:* ${rating}${reviews ? ` (${reviews})` : ''}` : '',
        `*Type:* ${record.featureType}`,
    ].filter(Boolean);

    const lines = [
        `:office: *${name}*`,
        facts.join('  •  '),
        anyRec.url ? `<${anyRec.url}|Open on YellowPages>` : '',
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
        const payload = format === 'slack' ? slackPayload(record) : record;
        const response = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(15_000),
        });
        // Drain the body so the connection can be reused
        await response.arrayBuffer().catch(() => undefined);
    } catch {
        log?.(LogMessages.webhookFailed);
    }
}
