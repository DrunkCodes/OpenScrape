/**
 * Real-time trust-directory alerts: every saved record can also be POSTed to a
 * user-supplied webhook (Slack, Discord, Zapier, Make, n8n, or a custom
 * outreach bot). Best-effort — failures never stop the run or dataset writes.
 */

import type { BusinessRecord, WebhookFormat } from '../types.js';
import { LogMessages } from './actorLog.js';

function slackPayload(record: BusinessRecord): Record<string, unknown> {
    const anyRec = record as unknown as Record<string, unknown>;
    const title = record.name || 'BBB business';
    const rating = record.rating ? `rated ${record.rating}` : 'not rated';
    const accredited = record.accredited === true ? 'Accredited' : record.accredited === false ? 'Not accredited' : 'Accreditation n/a';
    const phone = record.phone || 'n/a';
    const website = record.website || null;
    const address = record.formattedAddress || 'n/a';
    const complaints = record.complaintsTotal != null ? `${record.complaintsTotal} complaints` : null;
    const reviews = record.reviewsTotal != null ? `${record.reviewsTotal} reviews` : null;

    const facts = [
        `*Type:* ${record.featureType}`,
        `*Rating:* ${rating}`,
        `*Status:* ${accredited}`,
        `*Phone:* ${phone}`,
        `*Address:* ${address}`,
        reviews,
        complaints,
        website ? `*Website:* ${website}` : '',
    ].filter(Boolean);

    const lines = [
        `:office: *${title}*`,
        facts.join('  •  '),
        record.url ? `<${record.url}|Open on BBB>` : '',
        anyRec.searchKeyword ? `_Found via: ${String(anyRec.searchKeyword)}_` : '',
    ].filter(Boolean);

    return { text: lines.join('\n') };
}

/** Best-effort webhook push — failures never stop the run or dataset writes. */
export async function sendWebhook(
    record: BusinessRecord,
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
