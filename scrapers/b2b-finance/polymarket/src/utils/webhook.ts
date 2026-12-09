/**
 * Real-time market alerts: every saved record can also be POSTed to a
 * user-supplied webhook (Slack, Discord, Zapier, Make, n8n, or a custom
 * trading bot). Best-effort — failures never stop the run or dataset writes.
 */

import type { DatasetRecord, WebhookFormat } from '../types.js';
import { LogMessages } from './actorLog.js';

function slackPayload(record: DatasetRecord): Record<string, unknown> {
    const anyRec = record as unknown as Record<string, unknown>;
    const question =
        (anyRec.question as string) || (anyRec.event_title as string) || (anyRec.pseudonym as string) || 'Polymarket update';
    const price =
        anyRec.last_trade_price != null
            ? `last ${(Number(anyRec.last_trade_price) * 100).toFixed(1)}¢`
            : anyRec.price != null
              ? `${anyRec.price}`
              : 'n/a';
    const volume = anyRec.volume != null ? `vol ${anyRec.volume}` : null;
    const outcome = (anyRec.outcome as string) || null;
    const wallet = (anyRec.wallet as string) || (anyRec.trader as string) || null;
    const url = (anyRec.event_url as string) || (anyRec.url as string) || '';

    const facts = [
        `*Type:* ${record.featureType}`,
        `*Price:* ${price}`,
        volume,
        outcome ? `*Outcome:* ${outcome}` : '',
        wallet ? `*Wallet:* ${String(wallet).slice(0, 12)}…` : '',
    ].filter(Boolean);

    const lines = [
        `:chart_with_upwards_trend: *${question}*`,
        facts.join('  •  '),
        url ? `<${url}|Open on Polymarket>` : '',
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
